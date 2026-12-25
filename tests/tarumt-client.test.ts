// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TarumtClient } from '../src/main/integrations/tarumt/client';

const { requestJson, requestStatus, resolveCampusStatusUrl } = vi.hoisted(() => ({
  requestJson: vi.fn(),
  requestStatus: vi.fn(),
  resolveCampusStatusUrl: vi.fn(),
}));

vi.mock('../src/main/integrations/tarumt/http-client', () => ({ requestJson, requestStatus }));
vi.mock('../src/main/integrations/tarumt/campus-network', () => ({ resolveCampusStatusUrl }));

describe('TARUMT client behavior', () => {
  let client: TarumtClient;

  beforeEach(() => {
    vi.resetAllMocks();
    client = new TarumtClient({ signingKey: 'test-only' });
    resolveCampusStatusUrl.mockResolvedValue(null);
  });

  it.each([
    'getTodayAttendance', 'getTodayAttendanceTotal', 'getAttendanceSummary',
    'getTimetable', 'getExamTimetable', 'getCurrentResults', 'getOverallResults',
  ] as const)('rejects unreadable %s data without retrying', async (operation) => {
    requestJson.mockResolvedValue({ data: null });
    await expect(client[operation]('test-session')).rejects.toMatchObject({ code: 'PARSING' });
    expect(requestJson).toHaveBeenCalledOnce();
    expect(requestJson.mock.calls[0][0].rejectUnauthorized).toBe(true);
  });

  it('keeps student credentials out of request URLs', async () => {
    requestJson.mockRejectedValue(new Error('offline'));
    const password = 'synthetic-password';
    await expect(client.login({ username: 'DEMO', password, deviceId: 'test', deviceModel: 'test' }))
      .rejects.toThrow('offline');
    expect(requestJson).toHaveBeenCalledOnce();
    expect(requestJson.mock.calls[0][0].url).not.toContain(password);
  });

  it('does not retry an uncertain submission or run the network check', async () => {
    requestJson.mockRejectedValue(new Error('timeout'));
    await expect(client.takeAttendance({
      token: 'test-session', code: '000000', deviceId: 'test', deviceModel: 'test',
    })).rejects.toThrow('timeout');
    expect(requestJson).toHaveBeenCalledOnce();
    expect(requestStatus).not.toHaveBeenCalled();
  });

  it('does not send live requests when local configuration is missing', async () => {
    const unconfigured = new TarumtClient({ signingKey: '' });
    await expect(unconfigured.getAttendanceSummary('test-session')).rejects.toThrow(/not configured/);
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('does not disclose session values in logout URLs', async () => {
    await client.logout('test-session', 'test-device');
    expect(requestJson).toHaveBeenCalledOnce();
    expect(requestJson.mock.calls[0][0].url).not.toContain('test-session');
  });

  it('skips both status and DNS requests without consent', async () => {
    await expect(client.isOnCampusWifi('auth-token', () => false)).resolves.toBe(false);
    expect(requestStatus).not.toHaveBeenCalled();
    expect(resolveCampusStatusUrl).not.toHaveBeenCalled();
  });

  it('checks consent again after resolving a fallback address', async () => {
    let enabled = true;
    requestStatus.mockRejectedValueOnce(new Error('offline'));
    resolveCampusStatusUrl.mockImplementationOnce(async () => {
      enabled = false;
      return 'https://192.0.2.1/status';
    });
    await expect(client.isOnCampusWifi('auth-token', () => enabled)).resolves.toBe(false);
    expect(requestStatus).toHaveBeenCalledOnce();
  });

  it('does not confirm connectivity if both status requests fail', async () => {
    requestStatus.mockRejectedValue(new Error('offline'));
    resolveCampusStatusUrl.mockResolvedValue('https://192.0.2.1/status');
    await expect(client.isOnCampusWifi('auth-token', () => true)).resolves.toBe(false);
    expect(requestStatus).toHaveBeenCalledTimes(2);
  });

  it('does not retry or resolve another address after a successful status check', async () => {
    requestStatus.mockResolvedValue(200);
    await expect(client.isOnCampusWifi('test-session', () => true)).resolves.toBe(true);
    expect(requestStatus).toHaveBeenCalledOnce();
    expect(resolveCampusStatusUrl).not.toHaveBeenCalled();
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('only attempts the fallback when enabled', async () => {
    requestStatus.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(200);
    resolveCampusStatusUrl.mockResolvedValue('https://192.0.2.1/status');
    await expect(client.isOnCampusWifi('test-session', () => true)).resolves.toBe(true);
    expect(requestStatus).toHaveBeenCalledTimes(2);
  });
});
