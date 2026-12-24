# fdash core comparison (full)

2026-12-24T11:39:14.218Z to 2026-12-24T11:47:01.506Z. AMD Ryzen 7 9800X3D 8-Core Processor, 16 cores, Windows_NT Windows 11 Pro (10.0.26300), Node v26.15.1.

3 rounds, in the order node, rust, rust-unvalidated; rust, rust-unvalidated, node; rust-unvalidated, node, rust.

Rust executable: 17.3 MB, SHA-256 9ee7fb692d17be7c1237f9fd71caeb0190ab3e1d85ea4b4b5866093d2dc695b3.

Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and
the ratio to Node core (below 1: less). Memory is the private working set of every process of the core.
`checksum-big-file` measures plugin code, which runs in Node under every core.

## Start of the executable

| Scenario | Measure | Node core | Rust core, Rust worker | Rust core, Rust worker, no response validation |
| -------- | ------- | --------- | ---------------------- | ---------------------------------------------- |

## Scenarios

| Scenario              | Measure                                    | Node core                 | Rust core, Rust worker            | Rust core, Rust worker, no response validation |
| --------------------- | ------------------------------------------ | ------------------------- | --------------------------------- | ---------------------------------------------- |
| list-small            | ms (ms)                                    | 74.7 (68.8 to 98.9)       | 37.1 (35.9 to 46.7), **0.50x**    | 26.1 (25.3 to 34.9), **0.35x**                 |
| list-small            | CPU per repetition (ms)                    | 188 (156 to 218)          | 78.0 (31.0 to 78.0), **0.41x**    | 63.0 (32.0 to 78.0), **0.34x**                 |
| list-small            | peak memory (MiB)                          | 147 (147 to 159)          | 9.2 (6.8 to 13.2), **0.06x**      | 3.8 (3.8 to 3.9), **0.03x**                    |
| list-small            | peak memory without plugin processes (MiB) | 147 (147 to 159)          | 9.2 (6.8 to 13.2), **0.06x**      | 3.8 (3.8 to 3.9), **0.03x**                    |
| list-large            | ms (ms)                                    | 606 (580 to 631)          | 406 (399 to 423), **0.67x**       | 276 (273 to 285), **0.46x**                    |
| list-large            | CPU per repetition (ms)                    | 1,656 (1,578 to 1,891)    | 890 (812 to 922), **0.54x**       | 781 (750 to 828), **0.47x**                    |
| list-large            | peak memory (MiB)                          | 401 (400 to 525)          | 128 (127 to 129), **0.32x**       | 40.8 (38.7 to 44.6), **0.10x**                 |
| list-large            | peak memory without plugin processes (MiB) | 401 (400 to 525)          | 128 (127 to 129), **0.32x**       | 40.8 (38.7 to 44.6), **0.10x**                 |
| list-large-first-page | ms (ms)                                    | 612 (593 to 665)          | 399 (391 to 411), **0.65x**       | 274 (270 to 287), **0.45x**                    |
| list-large-first-page | CPU per repetition (ms)                    | 1,688 (1,500 to 1,890)    | 860 (828 to 953), **0.51x**       | 750 (656 to 813), **0.44x**                    |
| list-large-first-page | peak memory (MiB)                          | 474 (427 to 480)          | 132 (132 to 132), **0.28x**       | 42.6 (39.1 to 45.5), **0.09x**                 |
| list-large-first-page | peak memory without plugin processes (MiB) | 474 (427 to 480)          | 132 (132 to 132), **0.28x**       | 42.6 (39.1 to 45.5), **0.09x**                 |
| list-large-paged      | ms (ms)                                    | 773 (697 to 805)          | 533 (508 to 559), **0.69x**       | 416 (379 to 431), **0.54x**                    |
| list-large-paged      | CPU per repetition (ms)                    | 1,687 (1,593 to 1,844)    | 891 (844 to 938), **0.53x**       | 766 (703 to 781), **0.45x**                    |
| list-large-paged      | peak memory (MiB)                          | 477 (464 to 487)          | 132 (132 to 132), **0.28x**       | 42.0 (38.2 to 45.0), **0.09x**                 |
| list-large-paged      | peak memory without plugin processes (MiB) | 477 (464 to 487)          | 132 (132 to 132), **0.28x**       | 42.0 (38.2 to 45.0), **0.09x**                 |
| list-large-filter     | ms (ms)                                    | 492 (470 to 559)          | 218 (215 to 220), **0.44x**       | 218 (215 to 220), **0.44x**                    |
| list-large-filter     | CPU per repetition (ms)                    | 1,578 (1,437 to 1,641)    | 718 (640 to 735), **0.46x**       | 734 (672 to 750), **0.47x**                    |
| list-large-filter     | peak memory (MiB)                          | 441 (441 to 444)          | 38.4 (38.3 to 39.9), **0.09x**    | 38.9 (37.0 to 45.8), **0.09x**                 |
| list-large-filter     | peak memory without plugin processes (MiB) | 441 (441 to 444)          | 38.4 (38.3 to 39.9), **0.09x**    | 38.9 (37.0 to 45.8), **0.09x**                 |
| many-jobs             | ms (ms)                                    | 12,291 (12,204 to 12,404) | 1,043 (1,033 to 1,158), **0.08x** | 1,025 (1,016 to 1,066), **0.08x**              |
| many-jobs             | CPU per repetition (ms)                    | 16,281 (15,969 to 16,813) | 2,219 (1,812 to 2,547), **0.14x** | 1,969 (1,719 to 2,406), **0.12x**              |
| many-jobs             | peak memory (MiB)                          | 132 (131 to 134)          | 14.3 (14.0 to 14.7), **0.11x**    | 14.6 (13.9 to 14.9), **0.11x**                 |
| many-jobs             | peak memory without plugin processes (MiB) | 132 (131 to 134)          | 14.3 (14.0 to 14.7), **0.11x**    | 14.6 (13.9 to 14.9), **0.11x**                 |

## Details

| Scenario              | Measure                                          | Node core                             | Rust core, Rust worker                           | Rust core, Rust worker, no response validation   |
| --------------------- | ------------------------------------------------ | ------------------------------------- | ------------------------------------------------ | ------------------------------------------------ |
| list-small            | bytes (B)                                        | 1,597,857 (1,597,857 to 1,597,857)    | 1,597,857 (1,597,857 to 1,597,857), **1.00x**    | 1,597,857 (1,597,857 to 1,597,857), **1.00x**    |
| list-small            | idle memory before (MiB)                         | 86.1 (85.9 to 88.2)                   | 3.5 (3.4 to 3.5), **0.04x**                      | 3.2 (3.2 to 3.3), **0.04x**                      |
| list-small            | idle memory after (MiB)                          | 147 (147 to 159)                      | 4.0 (3.8 to 4.1), **0.03x**                      | 3.8 (3.5 to 3.9), **0.03x**                      |
| list-small            | peak memory of server (MiB)                      | 146 (146 to 159)                      | 8.3 (5.9 to 12.3), **0.06x**                     | 3.0 (2.9 to 3.1), **0.02x**                      |
| list-small            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      | 0.8 (0.8 to 0.9), **0.99x**                      |
| list-small            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | CPU of server, all repetitions (ms)              | 562 (547 to 563)                      | 234 (187 to 235), **0.42x**                      | 203 (157 to 218), **0.36x**                      |
| list-small            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 | 0.0 (0.0 to 0.0)                                 |
| list-large            | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large            | idle memory before (MiB)                         | 281 (265 to 282)                      | 4.9 (4.7 to 5.1), **0.02x**                      | 4.6 (4.3 to 4.8), **0.02x**                      |
| list-large            | idle memory after (MiB)                          | 401 (400 to 525)                      | 6.3 (6.1 to 6.3), **0.02x**                      | 4.9 (4.7 to 5.1), **0.01x**                      |
| list-large            | peak memory of server (MiB)                      | 400 (400 to 524)                      | 127 (126 to 128), **0.32x**                      | 39.9 (37.9 to 43.8), **0.10x**                   |
| list-large            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      | 0.8 (0.8 to 0.9), **0.99x**                      |
| list-large            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | CPU of server, all repetitions (ms)              | 5,156 (5,000 to 5,266)                | 2,656 (2,578 to 2,688), **0.52x**                | 2,328 (2,297 to 2,391), **0.45x**                |
| list-large            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 16.0)                                | 0.0 (0.0 to 16.0)                                |
| list-large-first-page | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large-first-page | idle memory before (MiB)                         | 349 (345 to 442)                      | 6.5 (6.5 to 6.8), **0.02x**                      | 4.9 (4.8 to 5.1), **0.01x**                      |
| list-large-first-page | idle memory after (MiB)                          | 387 (385 to 455)                      | 6.9 (6.3 to 7.0), **0.02x**                      | 5.3 (5.3 to 5.4), **0.01x**                      |
| list-large-first-page | peak memory of server (MiB)                      | 473 (427 to 480)                      | 131 (131 to 131), **0.28x**                      | 41.7 (38.3 to 44.7), **0.09x**                   |
| list-large-first-page | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      | 0.8 (0.8 to 0.9), **0.99x**                      |
| list-large-first-page | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | CPU of server, all repetitions (ms)              | 5,031 (4,906 to 5,250)                | 2,578 (2,547 to 2,671), **0.51x**                | 2,156 (2,156 to 2,312), **0.43x**                |
| list-large-first-page | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 | 15.0 (0.0 to 15.0)                               |
| list-large-paged      | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large-paged      | pages (count)                                    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | idle memory before (MiB)                         | 456 (444 to 457)                      | 6.7 (6.7 to 6.7), **0.01x**                      | 5.3 (5.1 to 5.3), **0.01x**                      |
| list-large-paged      | idle memory after (MiB)                          | 431 (383 to 462)                      | 7.3 (7.3 to 7.3), **0.02x**                      | 5.6 (5.5 to 5.9), **0.01x**                      |
| list-large-paged      | peak memory of server (MiB)                      | 476 (464 to 486)                      | 132 (131 to 132), **0.28x**                      | 41.2 (37.4 to 44.1), **0.09x**                   |
| list-large-paged      | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      | 0.8 (0.8 to 0.9), **0.99x**                      |
| list-large-paged      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | CPU of server, all repetitions (ms)              | 5,046 (4,844 to 5,265)                | 2,657 (2,656 to 2,687), **0.53x**                | 2,313 (2,187 to 2,328), **0.46x**                |
| list-large-paged      | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 15.0)                                | 0.0 (0.0 to 0.0)                                 |
| list-large-filter     | bytes (B)                                        | 1,857 (1,857 to 1,857)                | 1,857 (1,857 to 1,857), **1.00x**                | 1,857 (1,857 to 1,857), **1.00x**                |
| list-large-filter     | matches (count)                                  | 11.0 (11.0 to 11.0)                   | 11.0 (11.0 to 11.0), **1.00x**                   | 11.0 (11.0 to 11.0), **1.00x**                   |
| list-large-filter     | idle memory before (MiB)                         | 380 (378 to 391)                      | 6.8 (6.7 to 7.2), **0.02x**                      | 5.4 (5.4 to 5.4), **0.01x**                      |
| list-large-filter     | idle memory after (MiB)                          | 441 (390 to 444)                      | 7.0 (6.9 to 7.1), **0.02x**                      | 5.5 (5.3 to 5.8), **0.01x**                      |
| list-large-filter     | peak memory of server (MiB)                      | 440 (440 to 443)                      | 37.5 (37.4 to 39.1), **0.09x**                   | 38.0 (36.2 to 45.0), **0.09x**                   |
| list-large-filter     | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      | 0.8 (0.8 to 0.9), **0.99x**                      |
| list-large-filter     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | CPU of server, all repetitions (ms)              | 4,719 (4,515 to 4,797)                | 2,156 (2,015 to 2,188), **0.46x**                | 2,141 (2,141 to 2,172), **0.45x**                |
| list-large-filter     | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 | 0.0 (0.0 to 16.0)                                |
| many-jobs             | submitMs (ms)                                    | 198 (190 to 216)                      | 147 (142 to 156), **0.74x**                      | 151 (143 to 178), **0.76x**                      |
| many-jobs             | jobsPerSecond (1/s)                              | 16.3 (16.1 to 16.4)                   | 192 (173 to 194), **11.79x**                     | 195 (188 to 197), **11.99x**                     |
| many-jobs             | eventsPerSecond (1/s)                            | 97.6 (96.7 to 98.3)                   | 1,151 (1,036 to 1,162), **11.79x**               | 1,171 (1,126 to 1,181), **11.99x**               |
| many-jobs             | idle memory before (MiB)                         | 53.5 (52.4 to 54.0)                   | 9.1 (8.8 to 9.3), **0.17x**                      | 7.7 (7.5 to 7.9), **0.14x**                      |
| many-jobs             | idle memory after (MiB)                          | 81.3 (80.1 to 82.7)                   | 10.3 (10.0 to 10.6), **0.13x**                   | 9.5 (8.9 to 9.8), **0.12x**                      |
| many-jobs             | peak memory of server (MiB)                      | 80.4 (79.2 to 81.9)                   | 11.6 (11.4 to 12.0), **0.14x**                   | 10.9 (10.3 to 11.2), **0.14x**                   |
| many-jobs             | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **1.02x**                      | 0.8 (0.8 to 0.9), **1.02x**                      |
| many-jobs             | peak memory of worker (MiB)                      | 51.4 (51.3 to 51.5)                   | 1.9 (1.9 to 1.9), **0.04x**                      | 3.6 (1.9 to 3.8), **0.07x**                      |
| many-jobs             | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of worker (count)                 | 2.0 (2.0 to 2.0)                      | 2.0 (1.0 to 2.0), **1.00x**                      | 2.0 (2.0 to 2.0), **1.00x**                      |
| many-jobs             | CPU of server, all repetitions (ms)              | 4,390 (3,813 to 4,437)                | 2,360 (2,281 to 2,438), **0.54x**                | 2,157 (1,766 to 2,422), **0.49x**                |
| many-jobs             | CPU of conhost.exe, all repetitions (ms)         | 125 (110 to 157)                      | 125 (94.0 to 140), **1.00x**                     | 125 (94.0 to 141), **1.00x**                     |
| many-jobs             | CPU of worker, all repetitions (ms)              | 32,860 (32,279 to 33,278)             | 135 (90.0 to 230), **0.00x**                     | 151 (75.0 to 183), **0.00x**                     |
| many-jobs             | peak memory of starting-or-exiting (MiB)         | -                                     | 0.7                                              | 0.3                                              |
| many-jobs             | most processes of starting-or-exiting (count)    | -                                     | 1.0                                              | 1.0                                              |
| many-jobs             | CPU of starting-or-exiting, all repetitions (ms) | -                                     | 45.0                                             | 31.0                                             |
