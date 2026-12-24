# fdash core comparison (full)

2026-12-24T11:47:06.580Z to 2026-12-24T11:54:50.756Z. AMD Ryzen 7 9800X3D 8-Core Processor, 16 cores, Linux #1 SMP PREEMPT_DYNAMIC Thu Jun 5 18:30:46 UTC 2025 (6.6.87.2-microsoft-standard-WSL2), Node v26.15.1.

3 rounds, in the order node, rust, rust-unvalidated; rust, rust-unvalidated, node; rust-unvalidated, node, rust.

Rust executable: 16.0 MB, SHA-256 2761efd0b68d3b10102c995b0163a0bd76986f1d24353673c733986219a6ef00.

Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and
the ratio to Node core (below 1: less). Memory is the PSS of every process of the core.
`checksum-big-file` measures plugin code, which runs in Node under every core.

## Start of the executable

| Scenario | Measure | Node core | Rust core, Rust worker | Rust core, Rust worker, no response validation |
| -------- | ------- | --------- | ---------------------- | ---------------------------------------------- |

## Scenarios

| Scenario              | Measure                                    | Node core                 | Rust core, Rust worker            | Rust core, Rust worker, no response validation |
| --------------------- | ------------------------------------------ | ------------------------- | --------------------------------- | ---------------------------------------------- |
| list-small            | ms (ms)                                    | 385 (374 to 416)          | 19.6 (18.6 to 23.3), **0.05x**    | 12.4 (11.6 to 13.3), **0.03x**                 |
| list-small            | CPU per repetition (ms)                    | 530 (520 to 610)          | 20.0 (20.0 to 30.0), **0.04x**    | 10.0 (0.0 to 20.0), **0.02x**                  |
| list-small            | peak memory (MiB)                          | 174 (173 to 175)          | 45.5 (45.4 to 45.5), **0.26x**    | 20.6 (19.7 to 21.1), **0.12x**                 |
| list-small            | peak memory without plugin processes (MiB) | 174 (173 to 175)          | 45.5 (45.4 to 45.5), **0.26x**    | 20.6 (19.7 to 21.1), **0.12x**                 |
| list-large            | ms (ms)                                    | 3,840 (3,745 to 3,876)    | 206 (198 to 291), **0.05x**       | 135 (124 to 147), **0.04x**                    |
| list-large            | CPU per repetition (ms)                    | 5,300 (5,230 to 5,410)    | 210 (200 to 290), **0.04x**       | 150 (120 to 170), **0.03x**                    |
| list-large            | peak memory (MiB)                          | 487 (437 to 705)          | 325 (324 to 325), **0.67x**       | 99.1 (87.6 to 99.4), **0.20x**                 |
| list-large            | peak memory without plugin processes (MiB) | 487 (437 to 705)          | 325 (324 to 325), **0.67x**       | 99.1 (87.6 to 99.4), **0.20x**                 |
| list-large-first-page | ms (ms)                                    | 3,809 (3,768 to 3,883)    | 191 (188 to 194), **0.05x**       | 123 (118 to 131), **0.03x**                    |
| list-large-first-page | CPU per repetition (ms)                    | 5,280 (5,220 to 5,470)    | 190 (180 to 210), **0.04x**       | 130 (110 to 150), **0.02x**                    |
| list-large-first-page | peak memory (MiB)                          | 513 (493 to 555)          | 325 (325 to 325), **0.63x**       | 99.5 (99.4 to 119), **0.19x**                  |
| list-large-first-page | peak memory without plugin processes (MiB) | 513 (493 to 555)          | 325 (325 to 325), **0.63x**       | 99.5 (99.4 to 119), **0.19x**                  |
| list-large-paged      | ms (ms)                                    | 3,968 (3,892 to 4,014)    | 373 (334 to 436), **0.09x**       | 300 (258 to 317), **0.08x**                    |
| list-large-paged      | CPU per repetition (ms)                    | 5,270 (5,210 to 5,400)    | 210 (200 to 270), **0.04x**       | 130 (120 to 140), **0.02x**                    |
| list-large-paged      | peak memory (MiB)                          | 578 (515 to 599)          | 325 (322 to 405), **0.56x**       | 97.6 (94.6 to 106), **0.17x**                  |
| list-large-paged      | peak memory without plugin processes (MiB) | 578 (515 to 599)          | 325 (322 to 405), **0.56x**       | 97.6 (94.6 to 106), **0.17x**                  |
| list-large-filter     | ms (ms)                                    | 3,643 (3,599 to 3,717)    | 76.5 (75.9 to 79.4), **0.02x**    | 75.3 (73.8 to 79.7), **0.02x**                 |
| list-large-filter     | CPU per repetition (ms)                    | 5,110 (5,000 to 5,170)    | 80.0 (60.0 to 90.0), **0.02x**    | 80.0 (70.0 to 110), **0.02x**                  |
| list-large-filter     | peak memory (MiB)                          | 386 (345 to 509)          | 331 (328 to 430), **0.86x**       | 70.6 (70.3 to 86.4), **0.18x**                 |
| list-large-filter     | peak memory without plugin processes (MiB) | 386 (345 to 509)          | 331 (328 to 430), **0.86x**       | 70.6 (70.3 to 86.4), **0.18x**                 |
| many-jobs             | ms (ms)                                    | 5,693 (5,669 to 5,732)    | 381 (374 to 386), **0.07x**       | 376 (364 to 381), **0.07x**                    |
| many-jobs             | CPU per repetition (ms)                    | 12,810 (12,760 to 12,840) | 1,060 (1,040 to 1,090), **0.08x** | 1,050 (1,030 to 1,070), **0.08x**              |
| many-jobs             | peak memory (MiB)                          | 379 (318 to 399)          | 289 (251 to 317), **0.76x**       | 57.0 (36.3 to 78.1), **0.15x**                 |
| many-jobs             | peak memory without plugin processes (MiB) | 379 (318 to 399)          | 289 (251 to 317), **0.76x**       | 57.0 (36.3 to 78.1), **0.15x**                 |

## Details

| Scenario              | Measure                                          | Node core                             | Rust core, Rust worker                           | Rust core, Rust worker, no response validation   |
| --------------------- | ------------------------------------------------ | ------------------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| list-small            | bytes (B)                                        | 1,707,857 (1,707,857 to 1,707,857)    | 1,707,857 (1,707,857 to 1,707,857), **1.00x**    | 1,707,857 (1,707,857 to 1,707,857), **1.00x**    |
| list-small            | idle memory before (MiB)                         | 128 (126 to 129)                      | 30.1 (29.9 to 30.1), **0.24x**                   | 18.8 (15.3 to 18.9), **0.15x**                   |
| list-small            | idle memory after (MiB)                          | 174 (173 to 175)                      | 45.5 (45.4 to 45.5), **0.26x**                   | 19.3 (15.9 to 19.4), **0.11x**                   |
| list-small            | peak memory of server (MiB)                      | 174 (173 to 175)                      | 45.5 (45.4 to 45.5), **0.26x**                   | 20.6 (19.7 to 21.1), **0.12x**                   |
| list-small            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | CPU of server, all repetitions (ms)              | 1,630 (1,630 to 1,660)                | 70.0 (60.0 to 70.0), **0.04x**                   | 40.0 (30.0 to 40.0), **0.02x**                   |
| list-large            | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large            | idle memory before (MiB)                         | 296 (290 to 306)                      | 169 (166 to 170), **0.57x**                      | 44.9 (44.9 to 45.1), **0.15x**                   |
| list-large            | idle memory after (MiB)                          | 487 (437 to 587)                      | 325 (324 to 325), **0.67x**                      | 65.2 (65.0 to 84.2), **0.13x**                   |
| list-large            | peak memory of server (MiB)                      | 487 (437 to 705)                      | 325 (324 to 325), **0.67x**                      | 99.1 (87.6 to 99.4), **0.20x**                   |
| list-large            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | CPU of server, all repetitions (ms)              | 15,960 (15,930 to 16,070)             | 700 (690 to 710), **0.04x**                      | 410 (400 to 470), **0.03x**                      |
| list-large-first-page | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-first-page | idle memory before (MiB)                         | 357 (341 to 393)                      | 325 (325 to 325), **0.91x**                      | 65.2 (65.1 to 84.3), **0.18x**                   |
| list-large-first-page | idle memory after (MiB)                          | 457 (362 to 493)                      | 325 (324 to 325), **0.71x**                      | 65.3 (65.2 to 84.4), **0.14x**                   |
| list-large-first-page | peak memory of server (MiB)                      | 513 (493 to 555)                      | 325 (325 to 325), **0.63x**                      | 99.5 (99.4 to 119), **0.19x**                    |
| list-large-first-page | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | CPU of server, all repetitions (ms)              | 15,990 (15,740 to 16,050)             | 590 (570 to 610), **0.04x**                      | 390 (380 to 440), **0.02x**                      |
| list-large-paged      | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-paged      | pages (count)                                    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | idle memory before (MiB)                         | 430 (372 to 456)                      | 325 (15.9 to 325), **0.76x**                     | 65.5 (64.9 to 84.4), **0.15x**                   |
| list-large-paged      | idle memory after (MiB)                          | 572 (515 to 589)                      | 325 (322 to 405), **0.57x**                      | 44.8 (35.7 to 63.9), **0.08x**                   |
| list-large-paged      | peak memory of server (MiB)                      | 578 (515 to 599)                      | 325 (322 to 405), **0.56x**                      | 97.6 (94.6 to 106), **0.17x**                    |
| list-large-paged      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | CPU of server, all repetitions (ms)              | 15,840 (15,780 to 15,980)             | 660 (610 to 710), **0.04x**                      | 390 (380 to 420), **0.02x**                      |
| list-large-filter     | bytes (B)                                        | 1,978 (1,978 to 1,978)                | 1,978 (1,978 to 1,978), **1.00x**                | 1,978 (1,978 to 1,978), **1.00x**                |
| list-large-filter     | matches (count)                                  | 11.0 (11.0 to 11.0)                   | 11.0 (11.0 to 11.0), **1.00x**                   | 11.0 (11.0 to 11.0), **1.00x**                   |
| list-large-filter     | idle memory before (MiB)                         | 317 (311 to 503)                      | 325 (322 to 405), **1.03x**                      | 45.0 (45.0 to 64.0), **0.14x**                   |
| list-large-filter     | idle memory after (MiB)                          | 365 (332 to 378)                      | 303 (276 to 304), **0.83x**                      | 45.2 (45.0 to 64.0), **0.12x**                   |
| list-large-filter     | peak memory of server (MiB)                      | 386 (345 to 509)                      | 331 (328 to 430), **0.86x**                      | 70.6 (70.3 to 86.4), **0.18x**                   |
| list-large-filter     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | CPU of server, all repetitions (ms)              | 15,300 (15,180 to 15,380)             | 230 (220 to 240), **0.02x**                      | 230 (230 to 300), **0.02x**                      |
| many-jobs             | submitMs (ms)                                    | 302 (295 to 311)                      | 146 (125 to 162), **0.48x**                      | 154 (146 to 171), **0.51x**                      |
| many-jobs             | jobsPerSecond (1/s)                              | 35.1 (34.9 to 35.3)                   | 525 (518 to 535), **14.94x**                     | 532 (525 to 549), **15.13x**                     |
| many-jobs             | eventsPerSecond (1/s)                            | 211 (209 to 212)                      | 3,149 (3,107 to 3,208), **14.94x**               | 3,189 (3,150 to 3,296), **15.13x**               |
| many-jobs             | idle memory before (MiB)                         | 320 (252 to 341)                      | 280 (240 to 307), **0.88x**                      | 49.1 (29.3 to 68.1), **0.15x**                   |
| many-jobs             | idle memory after (MiB)                          | 260 (254 to 261)                      | 281 (242 to 309), **1.08x**                      | 50.6 (30.5 to 69.9), **0.19x**                   |
| many-jobs             | peak memory of server (MiB)                      | 320 (260 to 341)                      | 282 (243 to 309), **0.88x**                      | 51.7 (31.4 to 70.5), **0.16x**                   |
| many-jobs             | peak memory of worker (MiB)                      | 69.6 (69.4 to 69.7)                   | 8.1 (7.9 to 8.1), **0.12x**                      | 5.9 (5.7 to 8.2), **0.08x**                      |
| many-jobs             | peak memory of starting-or-exiting (MiB)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 | 0.0 (0.0 to 0.0)                                 |
| many-jobs             | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of worker (count)                 | 2.0 (2.0 to 2.0)                      | 2.0 (2.0 to 2.0), **1.00x**                      | 2.0 (2.0 to 2.0), **1.00x**                      |
| many-jobs             | most processes of starting-or-exiting (count)    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | CPU of server, all repetitions (ms)              | 2,380 (2,380 to 2,430)                | 1,910 (1,900 to 1,910), **0.80x**                | 1,870 (1,860 to 1,880), **0.79x**                |
| many-jobs             | CPU of worker, all repetitions (ms)              | 6,410 (6,300 to 6,550)                | 0.0 (0.0 to 0.0), **0.00x**                      | 0.0 (0.0 to 0.0), **0.00x**                      |
| many-jobs             | CPU of starting-or-exiting, all repetitions (ms) | 100 (100 to 210)                      | 0.0 (0.0 to 0.0), **0.00x**                      | 0.0 (0.0 to 0.0), **0.00x**                      |
