"""The visitor's IP address, including behind the Cloudflare tunnel.

In production the API is reached only through cloudflared, so the TCP peer is the
tunnel (the Docker network gateway), not the visitor. Cloudflare's edge puts the
visitor's address in ``CF-Connecting-IP``. That header is trusted only when the
peer is one of ``FORGE_TRUSTED_PROXIES``; from anywhere else it is ignored, so a
client cannot choose its own address.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Iterable

FORWARDED_HEADER = "cf-connecting-ip"

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


def parse_networks(spec: str) -> tuple[Network, ...]:
    """Comma-separated IPs or CIDRs, e.g. ``172.18.0.1`` or ``10.0.0.0/8, ::1``."""
    networks = []
    for part in spec.split(","):
        part = part.strip()
        if part:
            networks.append(ipaddress.ip_network(part, strict=False))
    return tuple(networks)


def _within(address: str, networks: Iterable[Network]) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return any(ip in network for network in networks)


def resolve_client_ip(peer: str | None, forwarded: str | None, trusted: Iterable[Network]) -> str:
    """The forwarded visitor address when the peer is a trusted proxy, otherwise the peer."""
    trusted = tuple(trusted)
    if peer and forwarded and trusted and _within(peer, trusted):
        try:
            return str(ipaddress.ip_address(forwarded.strip()))
        except ValueError:
            pass  # A malformed header falls back to the peer.
    return peer or "unknown"
