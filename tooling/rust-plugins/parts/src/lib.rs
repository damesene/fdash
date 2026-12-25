//! Lets the tests in JavaScript call the parts of a plugin, which its component does not export: a module with one
//! function, whose name, arguments and answer are JSON (`../../tests/parts-module.ts`). Only for tests: it panics on
//! what it does not understand. A call of the test's side blocks here, so every future is ready at once.
#![expect(
    clippy::expect_used,
    clippy::panic,
    reason = "code of the tests: what is wrong ends the test"
)]

use std::pin::pin;
use std::task::{Context, Poll, Waker};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::{Value, json};

/// What a function answers: its value or its failure, both JSON.
pub type Answer = Result<Value, Value>;

/// Bytes, which are `{"$bytes": "<base64>"}` in JSON.
#[derive(Debug, Clone, Default)]
pub struct Bytes(pub Vec<u8>);

#[derive(Serialize, Deserialize)]
struct Encoded {
    #[serde(rename = "$bytes")]
    bytes: String,
}

impl Serialize for Bytes {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let bytes = STANDARD.encode(&self.0);
        Encoded { bytes }.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for Bytes {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let encoded = Encoded::deserialize(deserializer)?;
        let bytes = STANDARD.decode(encoded.bytes);
        bytes.map(Self).map_err(serde::de::Error::custom)
    }
}

/// The arguments of a function, as a tuple.
pub fn arguments<T: DeserializeOwned>(arguments: Value) -> T {
    serde_json::from_value(arguments).expect("the arguments of the function")
}

pub fn answer(value: impl Serialize) -> Value {
    serde_json::to_value(value).expect("an answer in JSON")
}

pub fn answered<T: Serialize, E: Serialize>(result: Result<T, E>) -> Answer {
    result.map(answer).map_err(answer)
}

/// The value of a future that waits for nothing but [`ask`].
pub fn ready<T>(future: impl Future<Output = T>) -> T {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(value) => value,
        Poll::Pending => panic!("a call of the test's side blocks"),
    }
}

/// Calls a function of the test's side and waits for its answer.
pub fn ask<T: DeserializeOwned>(name: &str, arguments: impl Serialize) -> Result<T, Value> {
    let request = serde_json::to_vec(&json!([name, arguments])).expect("a request in JSON");
    let answer = link::ask(&request);
    match serde_json::from_slice(&answer).expect("an answer in JSON") {
        Told::Ok(value) => Ok(value),
        Told::Err(failure) => Err(failure),
    }
}

/// What both sides answer.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Told<T> {
    Ok(T),
    Err(Value),
}

#[doc(hidden)]
pub fn serve(request: &[u8], run: impl FnOnce(&str, Value) -> Answer) -> Vec<u8> {
    let (name, arguments): (String, Value) =
        serde_json::from_slice(request).expect("a request in JSON");
    let told = match run(&name, arguments) {
        Ok(value) => Told::Ok(value),
        Err(failure) => Told::Err(failure),
    };
    serde_json::to_vec(&told).expect("an answer in JSON")
}

/// Exports `$run`, a `fn(&str, Value) -> Answer`, to the tests.
#[macro_export]
macro_rules! export_parts {
    ($run:path) => {
        #[unsafe(no_mangle)]
        extern "C" fn fdash_parts_call(request: *mut u8, length: usize) -> *mut u8 {
            // SAFETY: the test's side fills what `fdash_parts_allocate` gave it, and gives it back once.
            let request = unsafe { $crate::link::take(request, length) };
            $crate::link::tell_panics();
            $crate::link::give($crate::serve(&request, $run))
        }
    };
}

/// The memory both sides share. An answer is its length in four bytes and then its bytes.
#[doc(hidden)]
pub mod link {
    #[link(wasm_import_module = "fdash-parts")]
    unsafe extern "C" {
        #[link_name = "ask"]
        fn ask_raw(request: *const u8, length: usize) -> *mut u8;
        fn panicked(why: *const u8, length: usize);
    }

    #[unsafe(no_mangle)]
    extern "C" fn fdash_parts_allocate(length: usize) -> *mut u8 {
        Box::into_raw(vec![0_u8; length].into_boxed_slice()).cast()
    }

    /// Frees an answer once the test's side has copied it.
    #[unsafe(no_mangle)]
    extern "C" fn fdash_parts_free(answer: *mut u8, length: usize) {
        // SAFETY: the test's side gives back what `give` gave it, once, with its whole length.
        drop(unsafe { take(answer, length) });
    }

    /// # Safety
    /// `at` comes from `fdash_parts_allocate(length)` or [`give`] and is used no more after this.
    pub unsafe fn take(at: *mut u8, length: usize) -> Vec<u8> {
        // SAFETY: as the caller promises: a boxed slice of this length.
        unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, length)) }.into_vec()
    }

    /// Gives the test the message of a panic, which ends the module and says nothing by itself.
    pub fn tell_panics() {
        std::panic::set_hook(Box::new(|panic| {
            let why = panic.to_string();
            // SAFETY: the test's side reads the text before it returns.
            unsafe { panicked(why.as_ptr(), why.len()) };
        }));
    }

    pub fn give(answer: Vec<u8>) -> *mut u8 {
        let length = u32::try_from(answer.len()).expect("an answer below 4 GiB");
        let framed = [&length.to_le_bytes(), &*answer].concat();
        Box::into_raw(framed.into_boxed_slice()).cast()
    }

    pub(crate) fn ask(request: &[u8]) -> Vec<u8> {
        // SAFETY: the test's side reads the request before it answers, with memory of `fdash_parts_allocate`
        // whose first four bytes are the length of the rest.
        unsafe {
            let answer = ask_raw(request.as_ptr(), request.len());
            let mut length = [0; 4];
            answer.copy_to_nonoverlapping(length.as_mut_ptr(), length.len());
            let whole = take(answer, 4 + u32::from_le_bytes(length) as usize);
            whole.into_iter().skip(4).collect()
        }
    }
}
