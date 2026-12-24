# The measurement of the trial (README.md "Measuring"): the core, the plugins and Node are those of the image
# `fdash-bench`; added are the benchmark's new scenarios, the WebAssembly plugins and what runs them.
FROM fdash-bench
COPY --chown=node:node tooling/bench/src /app/tooling/bench/src
COPY --chown=node:node tooling/wasm-test-plugin/plugin.wasm /app/tooling/wasm-test-plugin/plugin.wasm
COPY --chown=node:node .test-tmp/wasmtime-trial/plugins /app/wasm/plugins
COPY --chown=node:node spikes/wasmtime /app/spikes/wasmtime
ARG CARGO_BUILD_JOBS
ENV CARGO_BUILD_JOBS=$CARGO_BUILD_JOBS
RUN cd spikes/wasmtime/host && cargo build --release && cp target/release/fdash-wasm-host-trial /app/wasm/ && rm -rf target \
 && printf 'node=%s\ncache=/bench/wasm-cache\nmemory-megabytes=512\n' "$(command -v node)" > /app/wasm/fdash-wasm-host.conf
ENTRYPOINT ["sh", "spikes/wasmtime/measure.sh"]
