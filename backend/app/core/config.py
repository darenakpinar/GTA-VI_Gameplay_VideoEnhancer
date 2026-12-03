"""Runtime configuration.

Every value comes from the environment (prefix ``FORGE_``) or ``backend/.env``.
Nothing here is specific to a GPU, a model or a host, so the same settings
object configures the API, the worker and the maintenance commands.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
VAR_DIR = BACKEND_DIR / "var"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="FORGE_",
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"

    # --- Infrastructure ----------------------------------------------------
    # SQLite is the zero-setup default; PostgreSQL is the supported production
    # database (see compose.yaml and .env.example).
    database_url: str = f"sqlite:///{VAR_DIR / 'forge.db'}"
    redis_url: str = "redis://localhost:6379/0"
    queue_name: str = "forge-enhance"

    # --- HTTP --------------------------------------------------------------
    # Origin of this API as the browser sees it; used to build media URLs.
    public_api_url: str = "http://localhost:8000"
    # Comma-separated list of browser origins allowed to call the API.
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    # Peers (IPs or CIDRs) allowed to report the visitor's address in CF-Connecting-IP.
    # Empty: never trusted, so the TCP peer is used. In production, the tunnel's gateway.
    trusted_proxies: str = ""

    session_cookie_name: str = "forge_session"
    session_cookie_secure: bool = False
    session_ttl_days: int = Field(default=30, gt=0)

    # --- Storage -----------------------------------------------------------
    storage_backend: Literal["local", "s3"] = "local"
    storage_root: Path = VAR_DIR / "storage"
    # Scratch space for in-flight uploads and worker jobs. Never served.
    work_dir: Path = VAR_DIR / "work"
    s3_bucket: str | None = None
    s3_endpoint_url: str | None = None
    s3_region: str | None = None
    s3_access_key_id: str | None = None
    s3_secret_access_key: str | None = None
    s3_prefix: str = ""

    # --- Upload limits (mirrored by src/lib/config/limits.ts) --------------
    max_upload_bytes: int = 300 * 1024 * 1024
    max_duration_seconds: float = 30.0
    # Standard and AI engines. Either orientation.
    max_long_edge: int = 1280
    max_short_edge: int = 720
    # Gameplay conforms any source onto a qualified 720p-4K canvas (portrait is turned sideways).
    gameplay_max_long_edge: int = 3840
    gameplay_max_short_edge: int = 2160
    allowed_video_codecs: str = "h264,hevc,vp9,av1"

    # Holder access stays closed until all four settings identify the intended deployment.
    holder_chain_id: int | None = Field(default=None, gt=0)
    holder_token_address: str | None = Field(default=None, pattern=r"^0x[0-9a-fA-F]{40}$")
    # Fallback minimum in whole tokens, used until a live price is available.
    holder_min_tokens: int | None = Field(default=None, gt=0)
    holder_rpc_url: str | None = None
    # Block the token balance is read at. "finalized" waits for L1 finality (about 18 min
    # on Robinhood Chain), so a fresh buyer would be refused that long; "latest" uses the
    # chain's sequencer-confirmed head. "safe" sits in between.
    holder_balance_block: Literal["finalized", "safe", "latest"] = "finalized"
    # Live pricing: each tier's minimum is the euro value below divided by the token's
    # EUR price (DexScreener pool price in USD over Chainlink EUR/USD), rounded up.
    holder_live_pricing: bool = True
    holder_min_value_eur_local: float = Field(default=4.99, gt=0)
    holder_min_value_eur_cloud: float = Field(default=7.99, gt=0)
    # Pools thinner than this are ignored, so a tiny pool can't set the price.
    holder_min_liquidity_usd: float = Field(default=10_000, ge=0)
    # Chainlink EUR/USD on Ethereum mainnet, read through its own Ethereum RPC so the token
    # can live on another chain (e.g. Robinhood Chain).
    holder_eur_usd_feed: str = Field(default="0xb49f677943BC038e9857d61E7d053CaA2C1734C1", pattern=r"^0x[0-9a-fA-F]{40}$")
    holder_eur_usd_rpc_url: str = "https://ethereum-rpc.publicnode.com"
    holder_price_url: str = "https://api.dexscreener.com/latest/dex/tokens/"

    # --- Processing --------------------------------------------------------
    ffmpeg_path: str = "ffmpeg"
    ffprobe_path: str = "ffprobe"
    ffprobe_timeout_seconds: int = 20
    # 0 lets FFmpeg choose. Set a cap on shared hosts.
    ffmpeg_threads: int = 0
    strip_metadata: bool = True
    # Wall-clock budget for one attempt, enforced by the worker itself.
    job_timeout_seconds: int = 600
    job_max_attempts: int = 3
    retry_backoff_seconds: int = 5
    # How often a running job reports progress and checks for cancellation.
    heartbeat_interval_seconds: float = 1.0
    # A running job whose heartbeat is older than this is considered lost.
    stale_job_seconds: int = 60
    worker_class: Literal["auto", "simple", "fork", "spawn"] = "auto"
    # "package.module:factory" returning an InferenceBackend. Unset: AI mode is unavailable.
    ai_backend: str | None = None
    # Set on NVIDIA workers with forge-interpolate and qualified model packages installed.
    gameplay_worker_path: str | None = None

    # --- Abuse and resource limits -----------------------------------------
    max_active_jobs_per_owner: int = 2
    # Total size of the files one owner may have stored at a time.
    max_owner_storage_bytes: int = 2 * 1024 * 1024 * 1024
    upload_rate_limit: int = 12
    job_rate_limit: int = 30
    session_rate_limit: int = 30
    rate_limit_window_seconds: int = 600

    # --- Retention ---------------------------------------------------------
    # Originals and outputs are deleted this long after they are created.
    asset_retention_hours: int = 24
    # Job and asset rows (metadata only) are kept this long after the files go.
    metadata_retention_days: int = 30
    # Access log with each request's IP address, written to daily files in this folder
    # and deleted after access_log_retention_days. Unset: no access log is written.
    access_log_dir: Path | None = None
    access_log_retention_days: int = Field(default=14, gt=0)
    # Wallet connection and verification records are kept this long.
    wallet_event_retention_days: int = Field(default=365, gt=0)

    @model_validator(mode="after")
    def _check_production(self) -> Settings:
        from app.core.client_ip import parse_networks

        try:
            parse_networks(self.trusted_proxies)
        except ValueError as exc:
            raise ValueError(f"FORGE_TRUSTED_PROXIES must be IPs or CIDRs: {exc}") from exc
        if self.environment == "production":
            if not self.session_cookie_secure:
                raise ValueError("FORGE_SESSION_COOKIE_SECURE must be true in production")
            if self.holder_rpc_url and not self.holder_rpc_url.startswith("https://"):
                raise ValueError("FORGE_HOLDER_RPC_URL requires HTTPS in production")
            if not self.holder_eur_usd_rpc_url.startswith("https://"):
                raise ValueError("FORGE_HOLDER_EUR_USD_RPC_URL requires HTTPS in production")
            if not self.cors_origin_list or any(not origin.startswith("https://") for origin in self.cors_origin_list):
                raise ValueError("FORGE_CORS_ORIGINS requires explicit HTTPS origins in production")
        if self.storage_backend == "s3" and not self.s3_bucket:
            raise ValueError("FORGE_S3_BUCKET is required when FORGE_STORAGE_BACKEND=s3")
        return self

    @property
    def trusted_proxy_networks(self) -> tuple:
        from app.core.client_ip import parse_networks

        return parse_networks(self.trusted_proxies)

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip().rstrip("/") for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def allowed_video_codec_set(self) -> frozenset[str]:
        return frozenset(codec.strip().lower() for codec in self.allowed_video_codecs.split(",") if codec.strip())

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()
