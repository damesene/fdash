//! Which size a rendition gets for the size it is shown in.

use fdash_domain::{RENDITION_BUCKETS, is_rendition_bucket, rendition_bucket_for};

#[test]
fn picks_the_smallest_bucket_at_least_as_large_as_the_shown_size() {
    for (edge, bucket) in [
        (1.0, 128),
        (128.0, 128),
        (129.0, 256),
        (40.0 * 2.625, 128),
        (1920.0, 2048),
    ] {
        assert_eq!(rendition_bucket_for(edge), bucket, "{edge}");
    }
}

#[test]
fn caps_at_the_largest_bucket() {
    assert_eq!(rendition_bucket_for(8000.0), 2048);
}

#[test]
fn accepts_only_the_buckets_of_the_table() {
    assert!(RENDITION_BUCKETS.into_iter().all(is_rendition_bucket));
    assert!(!is_rendition_bucket(300));
}
