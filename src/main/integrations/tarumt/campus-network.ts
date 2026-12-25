import { execFileSync } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { getServers } from 'node:dns';
import { isIPv4 } from 'node:net';

const CAMPUS_STATUS_HOST = 'connect.tarc.edu.my';

export function parseDhcpDnsServers(packet: string): string[] {
  const match = packet.match(/domain_name_server\s+\(ip_mult\):\s*\{([^}]+)\}/);
  if (!match?.[1]) return [];
  return match[1].split(',').map((value) => value.trim()).filter(isIPv4);
}

function activeDhcpDnsServers(): string[] {
  if (process.platform !== 'darwin') return [];
  for (const device of ['en0', 'en1']) {
    try {
      const packet = execFileSync('/usr/sbin/ipconfig', ['getpacket', device], {
        encoding: 'utf8',
        timeout: 2_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const servers = parseDhcpDnsServers(packet);
      if (servers.length > 0) return servers;
    } catch {
      // The interface may not exist or may not have a DHCP lease.
    }
  }
  return [];
}

function configuredDnsServers(): string[] {
  return getServers().filter(isIPv4);
}

/** Resolve the campus-only status host using the DNS servers supplied by the active Wi-Fi lease. */
export async function resolveCampusStatusUrl(): Promise<string | null> {
  const servers = process.platform === 'darwin'
    ? activeDhcpDnsServers()
    : configuredDnsServers();
  if (servers.length === 0) return null;
  try {
    const resolver = new Resolver();
    resolver.setServers(servers);
    const addresses = await resolver.resolve4(CAMPUS_STATUS_HOST);
    const address = addresses.find(isIPv4);
    return address ? `https://${address}/status` : null;
  } catch {
    return null;
  }
}
