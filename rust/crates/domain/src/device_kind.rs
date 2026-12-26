//! The kinds of devices that may have values of their own (ADR-0053).

text_enum! {
    /// A kind of device for which the user may choose other settings than for the rest, in the set of its name.
    /// It says which value fits, never what is allowed.
    DeviceKind {
        Phone = "phone",
    }
}
