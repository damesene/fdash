//! The values of `fdash.yaml` that the core needs, with their defaults.

/// Instance-wide values from `fdash.yaml` that the core needs. Read once at startup and never changed
/// by the app. Transport settings (host, port, public URL) and OS paths of roots are not part of it:
/// they belong to the composition root and the adapters.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct InstanceConfig {
    pub jobs: JobsConfig,
    pub plans: PlansConfig,
    pub uploads: UploadsConfig,
    pub plugins: PluginsConfig,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JobsConfig {
    pub max_concurrent: usize,
    pub max_concurrent_per_root: usize,
    pub fast_lane_slots: usize,
    pub retention_days: u32,
    pub draft_expiry_hours: u32,
    pub cancel_grace_seconds: u32,
    pub heartbeat_timeout_seconds: u32,
    pub verify_cross_device_move_with_checksum: bool,
    /// Here it only decides whether file calls are watched (ADR-0040, 2).
    pub synchronous_file_calls: bool,
    /// Maximum size of the content of a `WriteFile` operation in bytes (brief: default 1 MiB).
    pub max_write_file_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlansConfig {
    pub ttl_minutes: u32,
    pub max_per_user: usize,
    pub max_total_megabytes: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UploadsConfig {
    pub max_file_megabytes: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginsConfig {
    pub idle_shutdown_minutes: u32,
    pub call_timeout_seconds: u32,
}

impl Default for JobsConfig {
    fn default() -> Self {
        Self {
            max_concurrent: 4,
            max_concurrent_per_root: 2,
            fast_lane_slots: 2,
            retention_days: 30,
            draft_expiry_hours: 24,
            cancel_grace_seconds: 5,
            heartbeat_timeout_seconds: 15,
            verify_cross_device_move_with_checksum: false,
            synchronous_file_calls: true,
            max_write_file_bytes: 1024 * 1024,
        }
    }
}

impl Default for PlansConfig {
    fn default() -> Self {
        Self {
            ttl_minutes: 30,
            max_per_user: 50,
            max_total_megabytes: 50,
        }
    }
}

impl Default for UploadsConfig {
    fn default() -> Self {
        Self {
            max_file_megabytes: 4096,
        }
    }
}

impl Default for PluginsConfig {
    fn default() -> Self {
        Self {
            idle_shutdown_minutes: 5,
            call_timeout_seconds: 5,
        }
    }
}
