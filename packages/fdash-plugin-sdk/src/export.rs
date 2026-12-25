/// Makes a type the plugin of this component: `export!(MyPlugin: commands, tasks)`. The type implements [`Plugin`] and the
/// trait of every interface named here.
///
/// [`Plugin`]: crate::Plugin
#[macro_export]
macro_rules! export {
    ($plugin:ident $(: $($interface:ident),+ $(,)?)?) => {
        $crate::bindings::lifecycle::export!($plugin with_types_in $crate::bindings::lifecycle);
        $($(
            $crate::bindings::$interface::export!($plugin with_types_in $crate::bindings::$interface);
        )+)?
    };
}
