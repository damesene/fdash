# fdash core comparison (full)

2026-12-24T12:20:56.421Z to 2026-12-24T12:38:04.156Z. AMD Ryzen 7 9800X3D 8-Core Processor, 16 cores, Windows_NT Windows 11 Pro (10.0.26300), Node v26.15.1.

2 rounds, in the order node, rust-unvalidated; rust-unvalidated, node.

Rust executable: 17.3 MB, SHA-256 9ee7fb692d17be7c1237f9fd71caeb0190ab3e1d85ea4b4b5866093d2dc695b3.

Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and
the ratio to Node core (below 1: less). Memory is the private working set of every process of the core.
`checksum-big-file` measures plugin code, which runs in Node under every core.

## Start of the executable

| Scenario     | Measure             | Node core           | Rust core, Rust worker, no response validation |
| ------------ | ------------------- | ------------------- | ---------------------------------------------- |
| cold-start   | healthMs (ms)       | 192 (178 to 201)    | 57.6 (49.8 to 66.7), **0.30x**                 |
| worker-start | firstMessageMs (ms) | 40.9 (38.8 to 46.2) | 5.0 (4.2 to 5.7), **0.12x**                    |

## Scenarios

| Scenario              | Measure                                    | Node core                 | Rust core, Rust worker, no response validation |
| --------------------- | ------------------------------------------ | ------------------------- | ---------------------------------------------- |
| cold-start            | firstListingMs (ms)                        | 303 (300 to 310)          | 102 (89.8 to 110), **0.34x**                   |
| list-small            | ms (ms)                                    | 75.3 (69.2 to 91.9)       | 26.3 (25.6 to 27.0), **0.35x**                 |
| list-small            | CPU per repetition (ms)                    | 180 (140 to 281)          | 70.5 (62.0 to 94.0), **0.39x**                 |
| list-small            | peak memory (MiB)                          | 135 (134 to 136)          | 3.7 (3.6 to 3.8), **0.03x**                    |
| list-small            | peak memory without plugin processes (MiB) | 135 (134 to 136)          | 3.7 (3.6 to 3.8), **0.03x**                    |
| list-large            | ms (ms)                                    | 601 (594 to 633)          | 277 (274 to 280), **0.46x**                    |
| list-large            | CPU per repetition (ms)                    | 1,610 (1,500 to 1,875)    | 758 (703 to 828), **0.47x**                    |
| list-large            | peak memory (MiB)                          | 463 (415 to 510)          | 38.8 (38.7 to 38.8), **0.08x**                 |
| list-large            | peak memory without plugin processes (MiB) | 463 (415 to 510)          | 38.8 (38.7 to 38.8), **0.08x**                 |
| list-large-first-page | ms (ms)                                    | 619 (586 to 649)          | 273 (272 to 284), **0.44x**                    |
| list-large-first-page | CPU per repetition (ms)                    | 1,703 (1,594 to 1,781)    | 750 (688 to 828), **0.44x**                    |
| list-large-first-page | peak memory (MiB)                          | 446 (416 to 477)          | 42.1 (38.8 to 45.3), **0.09x**                 |
| list-large-first-page | peak memory without plugin processes (MiB) | 446 (416 to 477)          | 42.1 (38.8 to 45.3), **0.09x**                 |
| list-large-paged      | ms (ms)                                    | 729 (678 to 802)          | 396 (374 to 427), **0.54x**                    |
| list-large-paged      | CPU per repetition (ms)                    | 1,711 (1,625 to 1,828)    | 773 (687 to 828), **0.45x**                    |
| list-large-paged      | peak memory (MiB)                          | 510 (493 to 528)          | 41.3 (41.0 to 41.6), **0.08x**                 |
| list-large-paged      | peak memory without plugin processes (MiB) | 510 (493 to 528)          | 41.3 (41.0 to 41.6), **0.08x**                 |
| list-large-filter     | ms (ms)                                    | 479 (454 to 516)          | 219 (217 to 221), **0.46x**                    |
| list-large-filter     | CPU per repetition (ms)                    | 1,516 (1,438 to 1,703)    | 703 (657 to 781), **0.46x**                    |
| list-large-filter     | peak memory (MiB)                          | 429 (425 to 434)          | 37.1 (36.5 to 37.8), **0.09x**                 |
| list-large-filter     | peak memory without plugin processes (MiB) | 429 (425 to 434)          | 37.1 (36.5 to 37.8), **0.09x**                 |
| list-large-sorted     | status                                     | not supported             | not supported                                  |
| copy-small-files      | ms (ms)                                    | 14,072 (13,605 to 14,550) | 6,931 (6,762 to 7,003), **0.49x**              |
| copy-small-files      | CPU per repetition (ms)                    | 14,086 (13,968 to 14,328) | 7,039 (6,969 to 7,219), **0.50x**              |
| copy-small-files      | peak memory (MiB)                          | 212 (204 to 220)          | 14.5 (14.0 to 14.9), **0.07x**                 |
| copy-small-files      | peak memory without plugin processes (MiB) | 212 (204 to 220)          | 14.5 (14.0 to 14.9), **0.07x**                 |
| copy-big-file         | ms (ms)                                    | 1,376 (1,343 to 2,877)    | 586 (575 to 631), **0.43x**                    |
| copy-big-file         | CPU per repetition (ms)                    | 1,594 (1,515 to 1,813)    | 563 (547 to 578), **0.35x**                    |
| copy-big-file         | peak memory (MiB)                          | 216 (207 to 225)          | 11.8 (11.3 to 12.2), **0.05x**                 |
| copy-big-file         | peak memory without plugin processes (MiB) | 216 (207 to 225)          | 11.8 (11.3 to 12.2), **0.05x**                 |
| move-within-root      | ms (ms)                                    | 123 (120 to 124)          | 18.9 (18.6 to 19.3), **0.15x**                 |
| move-within-root      | CPU per repetition (ms)                    | 70.5 (47.0 to 94.0)       | 15.5 (15.0 to 32.0), **0.22x**                 |
| move-within-root      | peak memory (MiB)                          | 75.7 (75.3 to 76.1)       | 9.2 (7.3 to 11.1), **0.12x**                   |
| move-within-root      | peak memory without plugin processes (MiB) | 75.7 (75.3 to 76.1)       | 9.2 (7.3 to 11.1), **0.12x**                   |
| move-across-roots     | ms (ms)                                    | 125 (122 to 137)          | 18.3 (17.8 to 19.2), **0.15x**                 |
| move-across-roots     | CPU per repetition (ms)                    | 94.0 (62.0 to 156)        | 15.5 (0.0 to 16.0), **0.16x**                  |
| move-across-roots     | peak memory (MiB)                          | 75.9 (75.7 to 76.0)       | 9.2 (8.2 to 10.3), **0.12x**                   |
| move-across-roots     | peak memory without plugin processes (MiB) | 75.9 (75.7 to 76.0)       | 9.2 (8.2 to 10.3), **0.12x**                   |
| delete-small-files    | ms (ms)                                    | 2,501 (2,463 to 2,772)    | 1,103 (1,096 to 1,284), **0.44x**              |
| delete-small-files    | CPU per repetition (ms)                    | 2,524 (2,437 to 2,641)    | 1,172 (1,109 to 1,187), **0.46x**              |
| delete-small-files    | peak memory (MiB)                          | 113 (113 to 113)          | 14.0 (13.6 to 14.4), **0.12x**                 |
| delete-small-files    | peak memory without plugin processes (MiB) | 113 (113 to 113)          | 14.0 (13.6 to 14.4), **0.12x**                 |
| checksum-big-file     | ms (ms)                                    | 4,371 (4,355 to 4,388)    | 4,341 (4,332 to 4,397), **0.99x**              |
| checksum-big-file     | CPU per repetition (ms)                    | 5,656 (5,187 to 6,016)    | 5,672 (5,468 to 5,797), **1.00x**              |
| checksum-big-file     | peak memory (MiB)                          | 234 (227 to 241)          | 133 (133 to 134), **0.57x**                    |
| checksum-big-file     | peak memory without plugin processes (MiB) | 139 (139 to 139)          | 13.5 (13.0 to 14.0), **0.10x**                 |
| download-big-file     | ms (ms)                                    | 711 (678 to 777)          | 518 (458 to 611), **0.73x**                    |
| download-big-file     | CPU per repetition (ms)                    | 774 (360 to 1,125)        | 297 (266 to 375), **0.38x**                    |
| download-big-file     | peak memory (MiB)                          | 148 (147 to 149)          | 30.0 (29.5 to 30.6), **0.20x**                 |
| download-big-file     | peak memory without plugin processes (MiB) | 127 (126 to 128)          | 9.2 (8.8 to 9.7), **0.07x**                    |
| upload-put            | ms (ms)                                    | 385 (331 to 469)          | 304 (249 to 376), **0.79x**                    |
| upload-put            | CPU per repetition (ms)                    | 672 (469 to 828)          | 196 (140 to 250), **0.29x**                    |
| upload-put            | peak memory (MiB)                          | 150 (149 to 151)          | 32.6 (32.2 to 32.9), **0.22x**                 |
| upload-put            | peak memory without plugin processes (MiB) | 129 (128 to 130)          | 11.8 (11.5 to 12.0), **0.09x**                 |
| upload-job            | ms (ms)                                    | 404 (368 to 424)          | 359 (260 to 423), **0.89x**                    |
| upload-job            | CPU per repetition (ms)                    | 649 (484 to 797)          | 243 (140 to 313), **0.37x**                    |
| upload-job            | peak memory (MiB)                          | 152 (152 to 152)          | 33.2 (32.9 to 33.4), **0.22x**                 |
| upload-job            | peak memory without plugin processes (MiB) | 131 (131 to 131)          | 12.4 (12.0 to 12.7), **0.09x**                 |
| many-jobs             | ms (ms)                                    | 12,252 (12,230 to 12,276) | 1,038 (1,026 to 1,062), **0.08x**              |
| many-jobs             | CPU per repetition (ms)                    | 16,000 (15,782 to 16,390) | 1,953 (1,796 to 2,344), **0.12x**              |
| many-jobs             | peak memory (MiB)                          | 218 (218 to 218)          | 33.4 (33.1 to 33.7), **0.15x**                 |
| many-jobs             | peak memory without plugin processes (MiB) | 202 (202 to 202)          | 17.1 (16.8 to 17.5), **0.08x**                 |

## Details

| Scenario              | Measure                                          | Node core                             | Rust core, Rust worker, no response validation   |
| --------------------- | ------------------------------------------------ | ------------------------------------- | ------------------------------------------------ |
| cold-start            | stopMs (ms)                                      | 15.1 (12.4 to 15.9)                   | 8.6 (8.0 to 24.3), **0.57x**                     |
| cold-start            | processes (count)                                | 2.0 (2.0 to 2.0)                      | 2.0 (2.0 to 2.0), **1.00x**                      |
| cold-start            | privateWorkingSetMiB (MiB)                       | 92.8 (88.3 to 93.3)                   | 3.1 (2.8 to 3.2), **0.03x**                      |
| cold-start            | privateBytesMiB (MiB)                            | 134 (129 to 134)                      | 4.1 (3.8 to 4.2), **0.03x**                      |
| list-small            | bytes (B)                                        | 1,597,857 (1,597,857 to 1,597,857)    | 1,597,857 (1,597,857 to 1,597,857), **1.00x**    |
| list-small            | idle memory before (MiB)                         | 88.2 (88.1 to 88.3)                   | 3.2 (3.1 to 3.2), **0.04x**                      |
| list-small            | idle memory after (MiB)                          | 135 (134 to 136)                      | 3.6 (3.6 to 3.6), **0.03x**                      |
| list-small            | peak memory of server (MiB)                      | 134 (133 to 135)                      | 2.9 (2.8 to 3.0), **0.02x**                      |
| list-small            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| list-small            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | CPU of server, all repetitions (ms)              | 586 (532 to 640)                      | 219 (218 to 219), **0.37x**                      |
| list-small            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| list-large            | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large            | idle memory before (MiB)                         | 282 (282 to 283)                      | 4.5 (4.5 to 4.6), **0.02x**                      |
| list-large            | idle memory after (MiB)                          | 463 (415 to 510)                      | 4.8 (4.7 to 5.0), **0.01x**                      |
| list-large            | peak memory of server (MiB)                      | 462 (415 to 509)                      | 37.9 (37.9 to 38.0), **0.08x**                   |
| list-large            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| list-large            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | CPU of server, all repetitions (ms)              | 4,969 (4,844 to 5,094)                | 2,274 (2,250 to 2,297), **0.46x**                |
| list-large            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| list-large-first-page | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large-first-page | idle memory before (MiB)                         | 293 (293 to 293)                      | 5.2 (5.0 to 5.3), **0.02x**                      |
| list-large-first-page | idle memory after (MiB)                          | 388 (380 to 396)                      | 5.2 (5.0 to 5.4), **0.01x**                      |
| list-large-first-page | peak memory of server (MiB)                      | 446 (415 to 476)                      | 41.2 (38.0 to 44.4), **0.09x**                   |
| list-large-first-page | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| list-large-first-page | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | CPU of server, all repetitions (ms)              | 5,047 (5,000 to 5,094)                | 2,266 (2,203 to 2,328), **0.45x**                |
| list-large-first-page | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| list-large-paged      | bytes (B)                                        | 16,177,857 (16,177,857 to 16,177,857) | 16,177,857 (16,177,857 to 16,177,857), **1.00x** |
| list-large-paged      | pages (count)                                    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | idle memory before (MiB)                         | 419 (398 to 439)                      | 5.1 (4.9 to 5.2), **0.01x**                      |
| list-large-paged      | idle memory after (MiB)                          | 422 (384 to 459)                      | 5.3 (5.2 to 5.4), **0.01x**                      |
| list-large-paged      | peak memory of server (MiB)                      | 510 (492 to 527)                      | 40.5 (40.2 to 40.7), **0.08x**                   |
| list-large-paged      | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| list-large-paged      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | CPU of server, all repetitions (ms)              | 5,149 (5,047 to 5,250)                | 2,281 (2,266 to 2,296), **0.44x**                |
| list-large-paged      | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| list-large-filter     | bytes (B)                                        | 1,857 (1,857 to 1,857)                | 1,857 (1,857 to 1,857), **1.00x**                |
| list-large-filter     | matches (count)                                  | 11.0 (11.0 to 11.0)                   | 11.0 (11.0 to 11.0), **1.00x**                   |
| list-large-filter     | idle memory before (MiB)                         | 405 (392 to 418)                      | 5.3 (5.2 to 5.4), **0.01x**                      |
| list-large-filter     | idle memory after (MiB)                          | 389 (387 to 391)                      | 5.5 (5.3 to 5.7), **0.01x**                      |
| list-large-filter     | peak memory of server (MiB)                      | 428 (424 to 433)                      | 36.3 (35.6 to 36.9), **0.08x**                   |
| list-large-filter     | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| list-large-filter     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | CPU of server, all repetitions (ms)              | 4,626 (4,532 to 4,719)                | 2,133 (2,062 to 2,203), **0.46x**                |
| list-large-filter     | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| copy-small-files      | planMs (ms)                                      | 2.1 (1.9 to 2.5)                      | 1.7 (1.5 to 2.0), **0.80x**                      |
| copy-small-files      | filesPerSecond (1/s)                             | 711 (687 to 735)                      | 1,443 (1,428 to 1,479), **2.03x**                |
| copy-small-files      | idle memory before (MiB)                         | 127 (119 to 134)                      | 7.9 (7.4 to 8.4), **0.06x**                      |
| copy-small-files      | idle memory after (MiB)                          | 127 (120 to 135)                      | 7.7 (7.2 to 8.2), **0.06x**                      |
| copy-small-files      | peak memory of server (MiB)                      | 127 (119 to 134)                      | 8.2 (7.7 to 8.7), **0.06x**                      |
| copy-small-files      | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **1.02x**                      |
| copy-small-files      | peak memory of worker (MiB)                      | 84.9 (84.6 to 85.1)                   | 5.6 (5.6 to 5.6), **0.07x**                      |
| copy-small-files      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-small-files      | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-small-files      | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-small-files      | CPU of server, all repetitions (ms)              | 2,352 (1,906 to 2,797)                | 1,953 (1,891 to 2,015), **0.83x**                |
| copy-small-files      | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 7.5 (0.0 to 15.0)                                |
| copy-small-files      | CPU of worker, all repetitions (ms)              | 39,959 (39,904 to 40,014)             | 19,046 (18,983 to 19,108), **0.48x**             |
| copy-big-file         | mibPerSecond (MiB/s)                             | 1,488 (712 to 1,525)                  | 3,494 (3,246 to 3,559), **2.35x**                |
| copy-big-file         | idle memory before (MiB)                         | 127 (118 to 135)                      | 7.7 (7.2 to 8.2), **0.06x**                      |
| copy-big-file         | idle memory after (MiB)                          | 49.9 (49.6 to 50.3)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| copy-big-file         | peak memory of server (MiB)                      | 126 (118 to 134)                      | 8.0 (7.6 to 8.5), **0.06x**                      |
| copy-big-file         | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| copy-big-file         | peak memory of worker (MiB)                      | 93.0 (92.3 to 93.7)                   | 2.9 (2.9 to 2.9), **0.03x**                      |
| copy-big-file         | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-big-file         | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-big-file         | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-big-file         | CPU of server, all repetitions (ms)              | 55.0 (16.0 to 94.0)                   | 0.0 (0.0 to 0.0), **0.00x**                      |
| copy-big-file         | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| copy-big-file         | CPU of worker, all repetitions (ms)              | 4,742 (4,593 to 4,890)                | 1,569 (1,561 to 1,577), **0.33x**                |
| move-within-root      | planMs (ms)                                      | 2.0 (1.8 to 2.2)                      | 1.8 (1.4 to 2.0), **0.88x**                      |
| move-within-root      | filesPerSecond (1/s)                             | 81,271 (80,813 to 83,059)             | 529,185 (516,911 to 537,877), **6.51x**          |
| move-within-root      | idle memory before (MiB)                         | 50.6 (50.4 to 50.8)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| move-within-root      | idle memory after (MiB)                          | 50.6 (50.2 to 50.9)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| move-within-root      | peak memory of server (MiB)                      | 49.8 (49.5 to 50.1)                   | 7.5 (6.5 to 8.4), **0.15x**                      |
| move-within-root      | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| move-within-root      | peak memory of worker (MiB)                      | 25.4 (25.3 to 25.5)                   | 1.9, **0.07x**                                   |
| move-within-root      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-within-root      | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-within-root      | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0, **1.00x**                                   |
| move-within-root      | CPU of server, all repetitions (ms)              | 7.5 (0.0 to 15.0)                     | 23.5 (16.0 to 31.0), **3.13x**                   |
| move-within-root      | CPU of conhost.exe, all repetitions (ms)         | 15.5 (15.0 to 16.0)                   | 0.0 (0.0 to 0.0), **0.00x**                      |
| move-within-root      | CPU of worker, all repetitions (ms)              | 139 (123 to 155)                      | 15.0, **0.11x**                                  |
| move-across-roots     | planMs (ms)                                      | 1.8 (1.7 to 2.0)                      | 1.5 (1.4 to 1.6), **0.82x**                      |
| move-across-roots     | filesPerSecond (1/s)                             | 80,199 (72,743 to 82,081)             | 546,730 (519,656 to 561,032), **6.82x**          |
| move-across-roots     | idle memory before (MiB)                         | 50.4 (50.3 to 50.4)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| move-across-roots     | idle memory after (MiB)                          | 50.6 (50.3 to 50.8)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| move-across-roots     | peak memory of server (MiB)                      | 49.7 (49.5 to 50.0)                   | 7.5 (7.4 to 7.6), **0.15x**                      |
| move-across-roots     | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| move-across-roots     | peak memory of worker (MiB)                      | 25.3 (25.2 to 25.4)                   | 1.9, **0.07x**                                   |
| move-across-roots     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-across-roots     | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-across-roots     | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0, **1.00x**                                   |
| move-across-roots     | CPU of server, all repetitions (ms)              | 31.5 (16.0 to 47.0)                   | 8.0 (0.0 to 16.0), **0.25x**                     |
| move-across-roots     | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| move-across-roots     | CPU of worker, all repetitions (ms)              | 209 (186 to 232)                      | 0.0, **0.00x**                                   |
| delete-small-files    | planMs (ms)                                      | 1.7 (1.6 to 1.9)                      | 1.1 (0.9 to 1.4), **0.68x**                      |
| delete-small-files    | filesPerSecond (1/s)                             | 3,999 (3,607 to 4,060)                | 9,066 (7,789 to 9,125), **2.27x**                |
| delete-small-files    | idle memory before (MiB)                         | 50.6 (50.1 to 51.1)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| delete-small-files    | idle memory after (MiB)                          | 50.7 (50.4 to 51.0)                   | 7.7 (7.3 to 8.2), **0.15x**                      |
| delete-small-files    | peak memory of server (MiB)                      | 49.9 (49.5 to 50.4)                   | 8.0 (7.6 to 8.5), **0.16x**                      |
| delete-small-files    | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| delete-small-files    | peak memory of worker (MiB)                      | 62.3 (61.9 to 62.6)                   | 5.1 (5.1 to 5.1), **0.08x**                      |
| delete-small-files    | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| delete-small-files    | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| delete-small-files    | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| delete-small-files    | CPU of server, all repetitions (ms)              | 23.5 (16.0 to 31.0)                   | 0.0 (0.0 to 0.0), **0.00x**                      |
| delete-small-files    | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| delete-small-files    | CPU of worker, all repetitions (ms)              | 7,569 (7,405 to 7,733)                | 3,312 (3,296 to 3,327), **0.44x**                |
| checksum-big-file     | mibPerSecond (MiB/s)                             | 234 (233 to 235)                      | 236 (233 to 236), **1.01x**                      |
| checksum-big-file     | idle memory before (MiB)                         | 73.3 (72.6 to 74.1)                   | 29.6 (29.1 to 30.2), **0.40x**                   |
| checksum-big-file     | idle memory after (MiB)                          | 73.5 (72.9 to 74.0)                   | 29.8 (29.3 to 30.3), **0.41x**                   |
| checksum-big-file     | peak memory of server (MiB)                      | 52.3 (52.1 to 52.6)                   | 9.3 (8.8 to 9.8), **0.18x**                      |
| checksum-big-file     | peak memory of conhost.exe (MiB)                 | 1.7 (1.7 to 1.7)                      | 0.8 (0.8 to 0.8), **0.49x**                      |
| checksum-big-file     | peak memory of plugin-host (MiB)                 | 21.0 (21.0 to 21.1)                   | 20.8 (20.7 to 20.9), **0.99x**                   |
| checksum-big-file     | peak memory of worker (MiB)                      | 86.9 (86.9 to 87.0)                   | 3.4 (3.4 to 3.4), **0.04x**                      |
| checksum-big-file     | peak memory of plugin-sandbox (MiB)              | 91.9 (91.4 to 92.5)                   | 99.1 (98.1 to 100), **1.08x**                    |
| checksum-big-file     | peak memory of tasklist.exe (MiB)                | 1.5 (1.5 to 1.5)                      | -                                                |
| checksum-big-file     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of conhost.exe (count)            | 2.0 (2.0 to 2.0)                      | 1.0 (1.0 to 1.0), **0.50x**                      |
| checksum-big-file     | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of plugin-sandbox (count)         | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of tasklist.exe (count)           | 1.0 (1.0 to 1.0)                      | -                                                |
| checksum-big-file     | CPU of server, all repetitions (ms)              | 23.0 (15.0 to 31.0)                   | 39.0 (31.0 to 47.0), **1.70x**                   |
| checksum-big-file     | CPU of conhost.exe, all repetitions (ms)         | 15.0 (0.0 to 30.0)                    | 0.0 (0.0 to 0.0), **0.00x**                      |
| checksum-big-file     | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| checksum-big-file     | CPU of worker, all repetitions (ms)              | 2,905 (2,545 to 3,264)                | 2,506 (2,451 to 2,561), **0.86x**                |
| checksum-big-file     | CPU of plugin-sandbox, all repetitions (ms)      | 13,983 (13,686 to 14,280)             | 14,210 (14,014 to 14,406), **1.02x**             |
| checksum-big-file     | CPU of tasklist.exe, all repetitions (ms)        | 7.5 (0.0 to 15.0)                     | -                                                |
| download-big-file     | firstByteMs (ms)                                 | 4.2 (3.8 to 5.2)                      | 2.2 (1.7 to 3.8), **0.52x**                      |
| download-big-file     | mibPerSecond (MiB/s)                             | 1,441 (1,317 to 1,510)                | 1,984 (1,676 to 2,238), **1.38x**                |
| download-big-file     | idle memory before (MiB)                         | 86.0 (82.9 to 89.2)                   | 30.0 (29.5 to 30.6), **0.35x**                   |
| download-big-file     | idle memory after (MiB)                          | 144 (143 to 146)                      | 30.0 (29.5 to 30.6), **0.21x**                   |
| download-big-file     | peak memory of server (MiB)                      | 126 (126 to 127)                      | 8.4 (8.0 to 8.9), **0.07x**                      |
| download-big-file     | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| download-big-file     | peak memory of plugin-host (MiB)                 | 21.0 (21.0 to 21.1)                   | 20.8 (20.7 to 20.9), **0.99x**                   |
| download-big-file     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| download-big-file     | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| download-big-file     | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| download-big-file     | CPU of server, all repetitions (ms)              | 2,289 (1,968 to 2,609)                | 923 (829 to 1,016), **0.40x**                    |
| download-big-file     | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| download-big-file     | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| upload-put            | mibPerSecond (MiB/s)                             | 1,332 (1,091 to 1,545)                | 1,683 (1,360 to 2,057), **1.26x**                |
| upload-put            | idle memory before (MiB)                         | 114 (79.0 to 149)                     | 31.1 (30.4 to 31.8), **0.27x**                   |
| upload-put            | idle memory after (MiB)                          | 150 (149 to 151)                      | 30.0 (29.4 to 30.5), **0.20x**                   |
| upload-put            | peak memory of server (MiB)                      | 128 (128 to 129)                      | 10.9 (10.7 to 11.2), **0.09x**                   |
| upload-put            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| upload-put            | peak memory of plugin-host (MiB)                 | 21.0 (21.0 to 21.1)                   | 20.8 (20.7 to 20.9), **0.99x**                   |
| upload-put            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-put            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-put            | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-put            | CPU of server, all repetitions (ms)              | 2,008 (2,000 to 2,016)                | 602 (578 to 625), **0.30x**                      |
| upload-put            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| upload-put            | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| upload-job            | mibPerSecond (MiB/s)                             | 1,267 (1,208 to 1,393)                | 1,427 (1,209 to 1,965), **1.13x**                |
| upload-job            | idle memory before (MiB)                         | 116 (81.3 to 151)                     | 30.0 (29.4 to 30.5), **0.26x**                   |
| upload-job            | idle memory after (MiB)                          | 148 (147 to 148)                      | 27.1 (26.2 to 28.0), **0.18x**                   |
| upload-job            | peak memory of server (MiB)                      | 130 (130 to 130)                      | 11.5 (11.2 to 11.9), **0.09x**                   |
| upload-job            | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| upload-job            | peak memory of plugin-host (MiB)                 | 21.0 (21.0 to 21.1)                   | 20.8 (20.7 to 20.9), **0.99x**                   |
| upload-job            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-job            | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-job            | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-job            | CPU of server, all repetitions (ms)              | 1,875 (1,703 to 2,046)                | 695 (672 to 718), **0.37x**                      |
| upload-job            | CPU of conhost.exe, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| upload-job            | CPU of plugin-host, all repetitions (ms)         | 39.5 (0.0 to 79.0)                    | 0.0 (0.0 to 0.0), **0.00x**                      |
| many-jobs             | submitMs (ms)                                    | 208 (197 to 217)                      | 147 (139 to 150), **0.70x**                      |
| many-jobs             | jobsPerSecond (1/s)                              | 16.3 (16.3 to 16.4)                   | 193 (188 to 195), **11.81x**                     |
| many-jobs             | eventsPerSecond (1/s)                            | 97.9 (97.8 to 98.1)                   | 1,156 (1,130 to 1,169), **11.81x**               |
| many-jobs             | idle memory before (MiB)                         | 137 (135 to 139)                      | 27.5 (26.6 to 28.3), **0.20x**                   |
| many-jobs             | idle memory after (MiB)                          | 167 (167 to 168)                      | 27.5 (27.4 to 27.7), **0.16x**                   |
| many-jobs             | peak memory of server (MiB)                      | 150 (150 to 150)                      | 13.4 (13.0 to 13.8), **0.09x**                   |
| many-jobs             | peak memory of conhost.exe (MiB)                 | 0.8 (0.8 to 0.8)                      | 0.8 (0.8 to 0.8), **0.99x**                      |
| many-jobs             | peak memory of plugin-host (MiB)                 | 16.6 (16.6 to 16.7)                   | 16.3 (16.2 to 16.3), **0.98x**                   |
| many-jobs             | peak memory of worker (MiB)                      | 51.3 (51.3 to 51.3)                   | 2.9 (2.2 to 3.6), **0.06x**                      |
| many-jobs             | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of conhost.exe (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of worker (count)                 | 2.0 (2.0 to 2.0)                      | 2.0 (2.0 to 2.0), **1.00x**                      |
| many-jobs             | CPU of server, all repetitions (ms)              | 3,883 (3,750 to 4,016)                | 1,938 (1,922 to 1,953), **0.50x**                |
| many-jobs             | CPU of conhost.exe, all repetitions (ms)         | 133 (125 to 141)                      | 125 (94.0 to 156), **0.94x**                     |
| many-jobs             | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| many-jobs             | CPU of worker, all repetitions (ms)              | 32,308 (31,851 to 32,765)             | 98.5 (90.0 to 107), **0.00x**                    |
| many-jobs             | peak memory of starting-or-exiting (MiB)         | -                                     | 0.6 (0.5 to 0.7)                                 |
| many-jobs             | most processes of starting-or-exiting (count)    | -                                     | 1.0 (1.0 to 1.0)                                 |
| many-jobs             | CPU of starting-or-exiting, all repetitions (ms) | -                                     | 0.0 (0.0 to 0.0)                                 |
