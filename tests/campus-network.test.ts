// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseDhcpDnsServers } from '../src/main/integrations/tarumt/campus-network';

describe('campus network discovery', () => {
  it('reads the DNS servers supplied by a macOS DHCP lease', () => {
    expect(parseDhcpDnsServers('domain_name_server (ip_mult): {172.16.254.6, 172.16.254.5}\nend (none):'))
      .toEqual(['172.16.254.6', '172.16.254.5']);
  });

  it('ignores missing or malformed DNS values', () => {
    expect(parseDhcpDnsServers('domain_name_server: none')).toEqual([]);
    expect(parseDhcpDnsServers('domain_name_server (ip_mult): {not-an-ip}')).toEqual([]);
  });

  it('filters IPv6 values when the DHCP lease includes mixed address families', () => {
    expect(parseDhcpDnsServers('domain_name_server (ip_mult): {172.16.254.6,2001:db8::1}'))
      .toEqual(['172.16.254.6']);
  });
});
