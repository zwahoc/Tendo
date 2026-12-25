import {
  attendanceSummaryResponseSchema,
  attendanceDetailsResponseSchema,
  currentResultsResponseSchema,
  loginResponseSchema,
  takeAttendanceResponseSchema,
  todayAttendanceResponseSchema,
  todayAttendanceTotalResponseSchema,
  examTimetableResponseSchema,
  timetableResponseSchema,
  overallResultsResponseSchema,
  type AttendanceDetailsResponse,
  type AttendanceSummaryResponse,
  type LoginResponse,
  type TakeAttendanceResponse,
  type TodayAttendanceResponse,
  type TodayAttendanceTotalResponse,
  type ExamTimetableResponse,
  type TimetableResponse,
  type CurrentResultsResponse,
  type OverallResultsResponse,
} from '../../../shared/validation';
import { TarumtError } from './errors';
import { requestJson, requestStatus } from './http-client';
import { signRequest } from './sign-request';
import { resolveCampusStatusUrl } from './campus-network';

const APP_HOST = 'app.tarc.edu.my';
const APP_ORIGIN = 'ionic://localhost';
const APP_VERSION = '2.0.26';
const PLATFORM = 'ios';

const LOGIN_URL = `https://${APP_HOST}/MobileService/studentLogin.jsp`;
const ATTENDANCE_URL = `https://${APP_HOST}/MobileService/services/AJAXAttendance.jsp`;
const TIMETABLE_URL = `https://${APP_HOST}/MobileService/services/AJAXStudentTimetable.jsp`;
const LOGOUT_URL = `https://${APP_HOST}/MobileService/services/AJAXUpdateUserSession.jsp`;
const CURRENT_RESULTS_URL = `https://${APP_HOST}/MobileService/services/AJAXExamResultCurrentList.jsp`;
const OVERALL_RESULTS_URL = `https://${APP_HOST}/MobileService/services/AJAXExamResultOverallList.jsp`;
const EXAM_TIMETABLE_URL = `https://${APP_HOST}/MobileService/services/AJAXExamTimetable.jsp`;
const WIFI_STATUS_URL = 'https://connect.tarc.edu.my/status';

const LOGIN_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const AUTHENTICATED_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

interface ClientOptions {
  signingKey: string;
  allowInsecureTls?: boolean;
}

interface LoginRequest {
  username: string;
  password: string;
  deviceId: string;
  deviceModel: string;
}

interface AttendanceRequest {
  token: string;
  code: string;
  deviceId: string;
  deviceModel: string;
}

function timestamp(): string {
  return Math.floor(Date.now() / 1000).toString();
}

function assertApplicationSuccess(response: { msg: string; msgdesc?: string }, operation: string): void {
  if (response.msg === 'success' || response.msg === '') return;

  if (response.msg === 'taruc-ip') {
    throw new TarumtError(
      'UPSTREAM_REJECTION',
      'Attendance requires the TARUMT network.',
      'TARUMT returned the campus-network restriction response.',
    );
  }

  const failureText = `${response.msg} ${response.msgdesc ?? ''}`.toLowerCase();
  const authenticationFailure = ['login', 'token', 'session', 'auth'].some((word) =>
    failureText.includes(word),
  );

  throw new TarumtError(
    authenticationFailure ? 'AUTHENTICATION' : 'UPSTREAM_REJECTION',
    response.msgdesc || `TARUMT rejected ${operation}.`,
    `Upstream message: ${response.msg}`,
  );
}

export class TarumtClient {
  private readonly rejectUnauthorized: boolean;

  constructor(private readonly options: ClientOptions) {
    this.rejectUnauthorized = !options.allowInsecureTls;
  }

  private signedHeaders(content: string, token?: string, login = false): Record<string, string> {
    const requestTimestamp = timestamp();
    const headers: Record<string, string> = {
      Host: APP_HOST,
      Origin: APP_ORIGIN,
      'User-Agent': login ? LOGIN_USER_AGENT : AUTHENTICATED_USER_AGENT,
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
      Priority: 'u=3, i',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site',
      'X-Timestamp': requestTimestamp,
      'X-Signature': signRequest(content, requestTimestamp, this.options.signingKey),
    };

    if (token) {
      headers['X-Auth'] = token;
    }

    return headers;
  }

  async login(input: LoginRequest): Promise<LoginResponse> {
    const body = new URLSearchParams([
      ['username', input.username],
      ['password', input.password],
      ['deviceid', input.deviceId],
      ['devicemodel', input.deviceModel],
      ['appversion', APP_VERSION],
      ['fplatform', PLATFORM],
    ]).toString();

    const response = await requestJson<unknown>({
      method: 'POST',
      url: LOGIN_URL,
      headers: this.signedHeaders(body, undefined, true),
      body,
      rejectUnauthorized: this.rejectUnauthorized,
    });
    const parsed = loginResponseSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new TarumtError('PARSING', 'The login response had an unfamiliar format.');
    }
    assertApplicationSuccess(parsed.data, 'login');
    if (!parsed.data.token) {
      throw new TarumtError('PARSING', 'Login succeeded without returning a session token.');
    }
    return parsed.data;
  }

  async takeAttendance(input: AttendanceRequest): Promise<TakeAttendanceResponse> {
    const body = new URLSearchParams([
      ['act', 'insert'],
      ['fsigncd', input.code],
      ['deviceid', input.deviceId],
      ['devicemodel', input.deviceModel],
      ['appversion', APP_VERSION],
      ['fplatform', PLATFORM],
    ]).toString();

    const response = await requestJson<unknown>({
      method: 'POST',
      url: ATTENDANCE_URL,
      headers: this.signedHeaders(body, input.token),
      body,
      rejectUnauthorized: this.rejectUnauthorized,
    });
    const parsed = takeAttendanceResponseSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new TarumtError('PARSING', 'The attendance response had an unfamiliar format.');
    }
    assertApplicationSuccess(parsed.data, 'attendance submission');
    return parsed.data;
  }

  async getTodayAttendance(token: string): Promise<TodayAttendanceResponse> {
    return this.getAttendanceList(
      `act=get-today-list&appversion=${APP_VERSION}&fplatform=ios`,
      token,
      todayAttendanceResponseSchema,
      'today attendance',
    );
  }

  async getTodayAttendanceTotal(token: string): Promise<TodayAttendanceTotalResponse> {
    return this.getAttendanceList(
      `act=get-today-total&appversion=${APP_VERSION}&fplatform=ios`,
      token,
      todayAttendanceTotalResponseSchema,
      'today attendance total',
    );
  }

  async getAttendanceSummary(token: string): Promise<AttendanceSummaryResponse> {
    return this.getAttendanceList(
      `act=get-summary-list&appversion=${APP_VERSION}&fplatform=ios`,
      token,
      attendanceSummaryResponseSchema,
      'attendance summary',
    );
  }

  async getAttendanceDetails(token: string, courseCode: string): Promise<AttendanceDetailsResponse> {
    const query = new URLSearchParams([
      ['act', 'get-details-list'], ['funits', courseCode], ['appversion', APP_VERSION], ['fplatform', PLATFORM],
    ]).toString();
    return this.getAttendanceList(query, token, attendanceDetailsResponseSchema, 'attendance details');
  }

  private async getAttendanceList<T>(
    query: string,
    token: string,
    schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    operation: string,
  ): Promise<T> {
    const response = await requestJson<unknown>({
      method: 'GET',
      url: `${ATTENDANCE_URL}?${query}`,
      headers: this.signedHeaders(query, token),
      rejectUnauthorized: this.rejectUnauthorized,
    });
    const parsed = schema.safeParse(response.data);
    if (!parsed.success) {
      throw new TarumtError('PARSING', `The ${operation} response had an unfamiliar format.`);
    }
    assertApplicationSuccess(parsed.data as { msg: string; msgdesc?: string }, operation);
    return parsed.data;
  }

  async getTimetable(token: string, week = ''): Promise<TimetableResponse> {
    const query = `act=get&week=${encodeURIComponent(week)}&appversion=${APP_VERSION}&fplatform=ios`;
    const response = await requestJson<unknown>({
      method: 'GET',
      url: `${TIMETABLE_URL}?${query}`,
      headers: this.signedHeaders(query, token),
      rejectUnauthorized: this.rejectUnauthorized,
    });
    const parsed = timetableResponseSchema.safeParse(response.data);
    if (!parsed.success) {
      throw new TarumtError('PARSING', 'The timetable response had an unfamiliar format.');
    }
    return parsed.data;
  }

  async getExamTimetable(token: string): Promise<ExamTimetableResponse> {
    const query = `act=list&mversion=1&appversion=${APP_VERSION}&fplatform=ios`;
    const response = await requestJson<unknown>({
      method: 'GET', url: `${EXAM_TIMETABLE_URL}?${query}`,
      headers: this.signedHeaders(query, token), rejectUnauthorized: this.rejectUnauthorized,
    });
    const parsed = examTimetableResponseSchema.safeParse(response.data);
    if (!parsed.success) throw new TarumtError('PARSING', 'The examination timetable had an unfamiliar format.');
    if (parsed.data.msg !== 'success' && parsed.data.msg !== 'pending') assertApplicationSuccess(parsed.data, 'examination timetable');
    return parsed.data;
  }

  async getCurrentResults(token: string): Promise<CurrentResultsResponse> {
    return this.getResultList(CURRENT_RESULTS_URL, `act=list-current&appversion=${APP_VERSION}&fplatform=ios`, token, currentResultsResponseSchema, 'current results');
  }

  async getOverallResults(token: string): Promise<OverallResultsResponse> {
    return this.getResultList(OVERALL_RESULTS_URL, `act=list&appversion=${APP_VERSION}&fplatform=ios`, token, overallResultsResponseSchema, 'overall results');
  }

  private async getResultList<T>(url: string, query: string, token: string, schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, operation: string): Promise<T> {
    const response = await requestJson<unknown>({ method: 'GET', url: `${url}?${query}`, headers: this.signedHeaders(query, token), rejectUnauthorized: this.rejectUnauthorized });
    const parsed = schema.safeParse(response.data);
    if (!parsed.success) throw new TarumtError('PARSING', `The ${operation} response had an unfamiliar format.`);
    assertApplicationSuccess(parsed.data as { msg: string; msgdesc?: string }, operation);
    return parsed.data;
  }

  async logout(token: string, deviceId: string): Promise<void> {
    const body = new URLSearchParams([
      ['deviceid', deviceId],
      ['act', 'remove'],
      ['appversion', APP_VERSION],
      ['fplatform', PLATFORM],
    ]).toString();
    await requestJson<unknown>({
      method: 'POST',
      url: LOGOUT_URL,
      headers: this.signedHeaders(body, token),
      body,
      rejectUnauthorized: this.rejectUnauthorized,
    });
  }

  async isOnCampusWifi(token: string, canProbe: () => boolean): Promise<boolean> {
    if (!canProbe()) return false;
    const headers = {
      Host: APP_HOST,
      Origin: APP_ORIGIN,
      'User-Agent': AUTHENTICATED_USER_AGENT,
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      ...(token ? { 'X-Auth': token } : {}),
      'X-Requested-With': APP_HOST,
      'sec-ch-ua': '"Chromium";v="124", "Android WebView";v="124", "Not-A.Brand";v="99"',
      'sec-ch-ua-mobile': '?1',
      'sec-ch-ua-platform': '"Android"',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site',
    };
    const probe = async (url: string) => {
      await requestStatus({
        method: 'GET',
        url,
        headers,
        // This exception is limited to the opt-in status check. See SECURITY.md.
        rejectUnauthorized: false,
        timeoutMs: 5_000,
      });
    };
    try {
      await probe(WIFI_STATUS_URL);
      return true;
    } catch {
      if (!canProbe()) return false;
      const campusResolvedUrl = await resolveCampusStatusUrl();
      if (!campusResolvedUrl || !canProbe()) return false;
      try {
        await probe(campusResolvedUrl);
        return true;
      } catch {
        return false;
      }
    }
  }
}
