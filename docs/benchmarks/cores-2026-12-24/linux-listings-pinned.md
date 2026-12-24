# fdash core comparison (full)

2026-12-24T11:54:51.627Z to 2026-12-24T11:59:46.844Z. AMD Ryzen 7 9800X3D 8-Core Processor, 16 cores, Linux #1 SMP PREEMPT_DYNAMIC Thu Jun 5 18:30:46 UTC 2025 (6.6.87.2-microsoft-standard-WSL2), Node v26.15.1.

3 rounds, in the order node, rust, rust-unvalidated; rust, rust-unvalidated, node; rust-unvalidated, node, rust.

Rust executable: 16.0 MB, SHA-256 2761efd0b68d3b10102c995b0163a0bd76986f1d24353673c733986219a6ef00.

Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and
the ratio to Node core (below 1: less). Memory is the PSS of every process of the core.
`checksum-big-file` measures plugin code, which runs in Node under every core.

## Start of the executable

| Scenario | Measure | Node core | Rust core, Rust worker | Rust core, Rust worker, no response validation |
| -------- | ------- | --------- | ---------------------- | ---------------------------------------------- |

## Scenarios

| Scenario              | Measure                                    | Node core                 | Rust core, Rust worker         | Rust core, Rust worker, no response validation |
| --------------------- | ------------------------------------------ | ------------------------- | ------------------------------ | ---------------------------------------------- |
| list-small            | ms (ms)                                    | 80.9 (62.6 to 182)        | 24.1 (22.4 to 30.3), **0.30x** | 14.7 (13.2 to 18.0), **0.18x**                 |
| list-small            | CPU per repetition (ms)                    | 110 (100 to 270)          | 20.0 (10.0 to 30.0), **0.18x** | 10.0 (10.0 to 20.0), **0.09x**                 |
| list-small            | peak memory (MiB)                          | 176 (175 to 177)          | 46.1 (46.0 to 46.8), **0.26x** | 19.6 (16.5 to 21.3), **0.11x**                 |
| list-small            | peak memory without plugin processes (MiB) | 176 (175 to 177)          | 46.1 (46.0 to 46.8), **0.26x** | 19.6 (16.5 to 21.3), **0.11x**                 |
| list-large            | ms (ms)                                    | 722 (647 to 979)          | 263 (251 to 344), **0.36x**    | 174 (147 to 208), **0.24x**                    |
| list-large            | CPU per repetition (ms)                    | 1,030 (950 to 1,350)      | 210 (200 to 300), **0.20x**    | 140 (120 to 160), **0.14x**                    |
| list-large            | peak memory (MiB)                          | 476 (449 to 492)          | 330 (330 to 339), **0.69x**    | 97.2 (87.1 to 114), **0.20x**                  |
| list-large            | peak memory without plugin processes (MiB) | 476 (449 to 492)          | 330 (330 to 339), **0.69x**    | 97.2 (87.1 to 114), **0.20x**                  |
| list-large-first-page | ms (ms)                                    | 759 (648 to 967)          | 244 (230 to 261), **0.32x**    | 168 (136 to 179), **0.22x**                    |
| list-large-first-page | CPU per repetition (ms)                    | 1,100 (960 to 1,380)      | 200 (180 to 210), **0.18x**    | 130 (120 to 160), **0.12x**                    |
| list-large-first-page | peak memory (MiB)                          | 487 (476 to 521)          | 358 (355 to 365), **0.74x**    | 123 (107 to 138), **0.25x**                    |
| list-large-first-page | peak memory without plugin processes (MiB) | 487 (476 to 521)          | 358 (355 to 365), **0.74x**    | 123 (107 to 138), **0.25x**                    |
| list-large-paged      | ms (ms)                                    | 913 (831 to 965)          | 417 (378 to 494), **0.46x**    | 301 (273 to 359), **0.33x**                    |
| list-large-paged      | CPU per repetition (ms)                    | 1,070 (1,000 to 1,110)    | 210 (190 to 250), **0.20x**    | 130 (110 to 150), **0.12x**                    |
| list-large-paged      | peak memory (MiB)                          | 626 (560 to 661)          | 357 (356 to 360), **0.57x**    | 122 (105 to 140), **0.19x**                    |
| list-large-paged      | peak memory without plugin processes (MiB) | 626 (560 to 661)          | 357 (356 to 360), **0.57x**    | 122 (105 to 140), **0.19x**                    |
| list-large-filter     | ms (ms)                                    | 543 (526 to 560)          | 123 (117 to 127), **0.23x**    | 93.7 (90.9 to 126), **0.17x**                  |
| list-large-filter     | CPU per repetition (ms)                    | 840 (830 to 870)          | 90.0 (70.0 to 100), **0.11x**  | 90.0 (80.0 to 110), **0.11x**                  |
| list-large-filter     | peak memory (MiB)                          | 499 (444 to 508)          | 344 (334 to 362), **0.69x**    | 74.0 (50.8 to 100), **0.15x**                  |
| list-large-filter     | peak memory without plugin processes (MiB) | 499 (444 to 508)          | 344 (334 to 362), **0.69x**    | 74.0 (50.8 to 100), **0.15x**                  |
| many-jobs             | ms (ms)                                    | 5,735 (5,573 to 5,810)    | 470 (453 to 494), **0.08x**    | 474 (446 to 497), **0.08x**                    |
| many-jobs             | CPU per repetition (ms)                    | 10,540 (10,430 to 10,630) | 550 (550 to 580), **0.05x**    | 550 (530 to 570), **0.05x**                    |
| many-jobs             | peak memory (MiB)                          | 468 (335 to 518)          | 216 (209 to 235), **0.46x**    | 81.6 (41.4 to 85.3), **0.17x**                 |
| many-jobs             | peak memory without plugin processes (MiB) | 468 (335 to 518)          | 216 (209 to 235), **0.46x**    | 81.6 (41.4 to 85.3), **0.17x**                 |

## Details

| Scenario              | Measure                                          | Node core                             | Rust core, Rust worker                           | Rust core, Rust worker, no response validation   |
| --------------------- | ------------------------------------------------ | ------------------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| list-small            | bytes (B)                                        | 1,707,857 (1,707,857 to 1,707,857)    | 1,707,857 (1,707,857 to 1,707,857), **1.00x**    | 1,707,857 (1,707,857 to 1,707,857), **1.00x**    |
| list-small            | idle memory before (MiB)                         | 128 (128 to 131)                      | 30.5 (30.1 to 30.6), **0.24x**                   | 15.6 (15.5 to 15.9), **0.12x**                   |
| list-small            | idle memory after (MiB)                          | 176 (175 to 177)                      | 46.1 (46.0 to 46.8), **0.26x**                   | 16.5 (16.1 to 21.3), **0.09x**                   |
| list-small            | peak memory of server (MiB)                      | 176 (175 to 177)                      | 46.1 (46.0 to 46.8), **0.26x**                   | 19.6 (16.5 to 21.3), **0.11x**                   |
| list-small            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | CPU of server, all repetitions (ms)              | 460 (450 to 500)                      | 60.0 (60.0 to 60.0), **0.13x**                   | 40.0 (30.0 to 50.0), **0.09x**                   |
| list-large            | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large            | idle memory before (MiB)                         | 297 (295 to 320)                      | 170 (167 to 172), **0.57x**                      | 45.3 (45.3 to 49.9), **0.15x**                   |
| list-large            | idle memory after (MiB)                          | 445 (443 to 492)                      | 329 (325 to 334), **0.74x**                      | 70.3 (66.3 to 108), **0.16x**                    |
| list-large            | peak memory of server (MiB)                      | 476 (449 to 492)                      | 330 (330 to 339), **0.69x**                      | 97.2 (87.1 to 114), **0.20x**                    |
| list-large            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | CPU of server, all repetitions (ms)              | 3,290 (3,220 to 3,390)                | 710 (710 to 720), **0.22x**                      | 430 (380 to 450), **0.13x**                      |
| list-large-first-page | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-first-page | idle memory before (MiB)                         | 455 (414 to 459)                      | 328 (326 to 333), **0.72x**                      | 85.2 (72.4 to 110), **0.19x**                    |
| list-large-first-page | idle memory after (MiB)                          | 443 (404 to 458)                      | 329 (17.9 to 333), **0.74x**                     | 98.1 (91.8 to 113), **0.22x**                    |
| list-large-first-page | peak memory of server (MiB)                      | 487 (476 to 521)                      | 358 (355 to 365), **0.74x**                      | 123 (107 to 138), **0.25x**                      |
| list-large-first-page | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | CPU of server, all repetitions (ms)              | 3,330 (3,260 to 3,460)                | 590 (580 to 610), **0.18x**                      | 390 (380 to 430), **0.12x**                      |
| list-large-paged      | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-paged      | pages (count)                                    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | idle memory before (MiB)                         | 442 (412 to 445)                      | 18.2 (15.8 to 175), **0.04x**                    | 97.3 (89.4 to 109), **0.22x**                    |
| list-large-paged      | idle memory after (MiB)                          | 515 (458 to 540)                      | 331 (318 to 332), **0.64x**                      | 65.1 (47.3 to 69.6), **0.13x**                   |
| list-large-paged      | peak memory of server (MiB)                      | 626 (560 to 661)                      | 357 (356 to 360), **0.57x**                      | 122 (105 to 140), **0.19x**                      |
| list-large-paged      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | CPU of server, all repetitions (ms)              | 3,210 (3,170 to 3,250)                | 650 (610 to 660), **0.20x**                      | 390 (380 to 420), **0.12x**                      |
| list-large-filter     | bytes (B)                                        | 1,978 (1,978 to 1,978)                | 1,978 (1,978 to 1,978), **1.00x**                | 1,978 (1,978 to 1,978), **1.00x**                |
| list-large-filter     | matches (count)                                  | 11.0 (11.0 to 11.0)                   | 11.0 (11.0 to 11.0), **1.00x**                   | 11.0 (11.0 to 11.0), **1.00x**                   |
| list-large-filter     | idle memory before (MiB)                         | 477 (426 to 486)                      | 317 (310 to 333), **0.66x**                      | 68.0 (48.8 to 73.2), **0.14x**                   |
| list-large-filter     | idle memory after (MiB)                          | 499 (444 to 508)                      | 287 (207 to 333), **0.57x**                      | 69.9 (30.3 to 75.9), **0.14x**                   |
| list-large-filter     | peak memory of server (MiB)                      | 499 (444 to 508)                      | 344 (334 to 362), **0.69x**                      | 74.0 (50.8 to 100), **0.15x**                    |
| list-large-filter     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | CPU of server, all repetitions (ms)              | 2,520 (2,520 to 2,560)                | 250 (250 to 270), **0.10x**                      | 290 (250 to 300), **0.12x**                      |
| many-jobs             | submitMs (ms)                                    | 349 (283 to 369)                      | 163 (151 to 186), **0.47x**                      | 169 (157 to 189), **0.48x**                      |
| many-jobs             | jobsPerSecond (1/s)                              | 34.9 (34.4 to 35.9)                   | 426 (405 to 442), **12.21x**                     | 422 (402 to 448), **12.09x**                     |
| many-jobs             | eventsPerSecond (1/s)                            | 209 (207 to 215)                      | 2,555 (2,431 to 2,650), **12.21x**               | 2,530 (2,415 to 2,691), **12.09x**               |
| many-jobs             | idle memory before (MiB)                         | 409 (276 to 445)                      | 207 (201 to 227), **0.51x**                      | 73.9 (33.8 to 77.9), **0.18x**                   |
| many-jobs             | idle memory after (MiB)                          | 254 (245 to 442)                      | 208 (202 to 228), **0.82x**                      | 75.1 (34.8 to 79.0), **0.30x**                   |
| many-jobs             | peak memory of server (MiB)                      | 409 (276 to 456)                      | 210 (205 to 230), **0.51x**                      | 75.9 (35.7 to 80.1), **0.19x**                   |
| many-jobs             | peak memory of worker (MiB)                      | 69.3 (68.6 to 69.8)                   | 7.9 (7.0 to 7.9), **0.11x**                      | 6.8 (5.7 to 7.3), **0.10x**                      |
| many-jobs             | peak memory of starting-or-exiting (MiB)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0), **0.00x**                      | 0.0 (0.0 to 0.0), **0.00x**                      |
| many-jobs             | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of worker (count)                 | 2.0 (2.0 to 2.0)                      | 2.0 (2.0 to 2.0), **1.00x**                      | 2.0 (2.0 to 2.0), **1.00x**                      |
| many-jobs             | most processes of starting-or-exiting (count)    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | CPU of server, all repetitions (ms)              | 1,600 (1,570 to 1,700)                | 850 (850 to 850), **0.53x**                      | 810 (810 to 850), **0.51x**                      |
| many-jobs             | CPU of worker, all repetitions (ms)              | 5,570 (5,520 to 5,850)                | 0.0 (0.0 to 0.0), **0.00x**                      | 0.0 (0.0 to 0.0), **0.00x**                      |
| many-jobs             | CPU of starting-or-exiting, all repetitions (ms) | 150 (120 to 160)                      | 0.0 (0.0 to 0.0), **0.00x**                      | 0.0 (0.0 to 0.0), **0.00x**                      |
