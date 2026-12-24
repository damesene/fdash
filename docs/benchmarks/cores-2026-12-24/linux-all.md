# fdash core comparison (full)

2026-12-24T12:10:49.053Z to 2026-12-24T12:20:55.823Z. AMD Ryzen 7 9800X3D 8-Core Processor, 16 cores, Linux #1 SMP PREEMPT_DYNAMIC Thu Jun 5 18:30:46 UTC 2025 (6.6.87.2-microsoft-standard-WSL2), Node v26.15.1.

2 rounds, in the order node, rust-unvalidated; rust-unvalidated, node.

Rust executable: 16.0 MB, SHA-256 2761efd0b68d3b10102c995b0163a0bd76986f1d24353673c733986219a6ef00.

Each figure is the median of all samples of all rounds, with the lowest and the highest in brackets, and
the ratio to Node core (below 1: less). Memory is the PSS of every process of the core.
`checksum-big-file` measures plugin code, which runs in Node under every core.

## Start of the executable

| Scenario     | Measure             | Node core           | Rust core, Rust worker, no response validation |
| ------------ | ------------------- | ------------------- | ---------------------------------------------- |
| cold-start   | healthMs (ms)       | 175 (170 to 188)    | 36.5 (35.3 to 39.6), **0.21x**                 |
| worker-start | firstMessageMs (ms) | 40.7 (37.7 to 43.7) | 2.9 (2.6 to 3.2), **0.07x**                    |

## Scenarios

| Scenario              | Measure                                    | Node core                 | Rust core, Rust worker, no response validation |
| --------------------- | ------------------------------------------ | ------------------------- | ---------------------------------------------- |
| cold-start            | firstListingMs (ms)                        | 587 (573 to 628)          | 66.1 (63.5 to 71.8), **0.11x**                 |
| list-small            | ms (ms)                                    | 386 (379 to 409)          | 11.8 (11.1 to 12.7), **0.03x**                 |
| list-small            | CPU per repetition (ms)                    | 540 (520 to 600)          | 10.0 (10.0 to 20.0), **0.02x**                 |
| list-small            | peak memory (MiB)                          | 175 (175 to 176)          | 19.3 (19.2 to 19.4), **0.11x**                 |
| list-small            | peak memory without plugin processes (MiB) | 175 (175 to 176)          | 19.3 (19.2 to 19.4), **0.11x**                 |
| list-large            | ms (ms)                                    | 3,822 (3,811 to 3,876)    | 128 (122 to 136), **0.03x**                    |
| list-large            | CPU per repetition (ms)                    | 5,355 (5,300 to 5,430)    | 130 (120 to 150), **0.02x**                    |
| list-large            | peak memory (MiB)                          | 430 (415 to 445)          | 96.1 (93.1 to 99.2), **0.22x**                 |
| list-large            | peak memory without plugin processes (MiB) | 430 (415 to 445)          | 96.1 (93.1 to 99.2), **0.22x**                 |
| list-large-first-page | ms (ms)                                    | 3,867 (3,825 to 3,921)    | 124 (117 to 131), **0.03x**                    |
| list-large-first-page | CPU per repetition (ms)                    | 5,360 (5,270 to 5,480)    | 130 (120 to 150), **0.02x**                    |
| list-large-first-page | peak memory (MiB)                          | 488 (471 to 506)          | 119 (119 to 119), **0.24x**                    |
| list-large-first-page | peak memory without plugin processes (MiB) | 488 (471 to 506)          | 119 (119 to 119), **0.24x**                    |
| list-large-paged      | ms (ms)                                    | 3,989 (3,926 to 3,998)    | 306 (263 to 310), **0.08x**                    |
| list-large-paged      | CPU per repetition (ms)                    | 5,315 (5,210 to 5,380)    | 130 (120 to 150), **0.02x**                    |
| list-large-paged      | peak memory (MiB)                          | 581 (578 to 585)          | 115 (111 to 119), **0.20x**                    |
| list-large-paged      | peak memory without plugin processes (MiB) | 581 (578 to 585)          | 115 (111 to 119), **0.20x**                    |
| list-large-filter     | ms (ms)                                    | 3,661 (3,612 to 3,721)    | 75.3 (74.2 to 76.2), **0.02x**                 |
| list-large-filter     | CPU per repetition (ms)                    | 5,100 (5,010 to 5,170)    | 75.0 (70.0 to 90.0), **0.01x**                 |
| list-large-filter     | peak memory (MiB)                          | 464 (414 to 514)          | 50.5 (50.4 to 50.6), **0.11x**                 |
| list-large-filter     | peak memory without plugin processes (MiB) | 464 (414 to 514)          | 50.5 (50.4 to 50.6), **0.11x**                 |
| list-large-sorted     | status                                     | not supported             | not supported                                  |
| copy-small-files      | ms (ms)                                    | 2,782 (2,765 to 2,881)    | 1,330 (1,326 to 1,341), **0.48x**              |
| copy-small-files      | CPU per repetition (ms)                    | 3,545 (3,480 to 3,680)    | 2,370 (2,360 to 2,380), **0.67x**              |
| copy-small-files      | peak memory (MiB)                          | 493 (423 to 563)          | 38.4 (37.5 to 39.4), **0.08x**                 |
| copy-small-files      | peak memory without plugin processes (MiB) | 493 (423 to 563)          | 38.4 (37.5 to 39.4), **0.08x**                 |
| copy-big-file         | ms (ms)                                    | 2,002 (1,819 to 2,719)    | 440 (436 to 453), **0.22x**                    |
| copy-big-file         | CPU per repetition (ms)                    | 2,255 (2,080 to 3,020)    | 440 (440 to 460), **0.20x**                    |
| copy-big-file         | peak memory (MiB)                          | 325 (279 to 372)          | 23.3 (22.8 to 23.7), **0.07x**                 |
| copy-big-file         | peak memory without plugin processes (MiB) | 325 (279 to 372)          | 23.3 (22.8 to 23.7), **0.07x**                 |
| move-within-root      | ms (ms)                                    | 60.5 (59.2 to 62.3)       | 5.3 (5.1 to 6.5), **0.09x**                    |
| move-within-root      | CPU per repetition (ms)                    | 65.0 (50.0 to 90.0)       | 5.0 (0.0 to 20.0), **0.08x**                   |
| move-within-root      | peak memory (MiB)                          | 203 (200 to 207)          | 17.9 (17.8 to 18.1), **0.09x**                 |
| move-within-root      | peak memory without plugin processes (MiB) | 203 (200 to 207)          | 17.9 (17.8 to 18.1), **0.09x**                 |
| move-across-roots     | ms (ms)                                    | 61.1 (60.5 to 63.8)       | 5.0 (4.8 to 5.1), **0.08x**                    |
| move-across-roots     | CPU per repetition (ms)                    | 70.0 (50.0 to 80.0)       | 10.0 (0.0 to 20.0), **0.14x**                  |
| move-across-roots     | peak memory (MiB)                          | 203 (199 to 206)          | 18.0 (17.8 to 18.2), **0.09x**                 |
| move-across-roots     | peak memory without plugin processes (MiB) | 203 (199 to 206)          | 18.0 (17.8 to 18.2), **0.09x**                 |
| delete-small-files    | ms (ms)                                    | 424 (416 to 432)          | 113 (108 to 125), **0.27x**                    |
| delete-small-files    | CPU per repetition (ms)                    | 530 (510 to 550)          | 110 (100 to 120), **0.21x**                    |
| delete-small-files    | peak memory (MiB)                          | 258 (253 to 263)          | 28.6 (28.4 to 28.8), **0.11x**                 |
| delete-small-files    | peak memory without plugin processes (MiB) | 258 (253 to 263)          | 28.6 (28.4 to 28.8), **0.11x**                 |
| checksum-big-file     | ms (ms)                                    | 5,010 (4,981 to 5,070)    | 5,131 (5,082 to 5,315), **1.02x**              |
| checksum-big-file     | CPU per repetition (ms)                    | 7,285 (7,250 to 7,320)    | 7,160 (7,100 to 7,300), **0.98x**              |
| checksum-big-file     | peak memory (MiB)                          | 366 (361 to 370)          | 168 (167 to 169), **0.46x**                    |
| checksum-big-file     | peak memory without plugin processes (MiB) | 233 (229 to 238)          | 22.5 (22.3 to 22.7), **0.10x**                 |
| download-big-file     | ms (ms)                                    | 440 (431 to 447)          | 277 (275 to 278), **0.63x**                    |
| download-big-file     | CPU per repetition (ms)                    | 820 (800 to 900)          | 390 (380 to 400), **0.48x**                    |
| download-big-file     | peak memory (MiB)                          | 243 (241 to 245)          | 60.2 (60.2 to 60.3), **0.25x**                 |
| download-big-file     | peak memory without plugin processes (MiB) | 210 (207 to 213)          | 21.0 (20.7 to 21.2), **0.10x**                 |
| upload-put            | ms (ms)                                    | 717 (699 to 799)          | 137 (136 to 139), **0.19x**                    |
| upload-put            | CPU per repetition (ms)                    | 1,080 (1,030 to 1,100)    | 205 (200 to 210), **0.19x**                    |
| upload-put            | peak memory (MiB)                          | 222 (219 to 226)          | 66.3 (65.6 to 66.9), **0.30x**                 |
| upload-put            | peak memory without plugin processes (MiB) | 189 (186 to 193)          | 27.0 (26.1 to 27.9), **0.14x**                 |
| upload-job            | ms (ms)                                    | 730 (723 to 821)          | 140 (140 to 169), **0.19x**                    |
| upload-job            | CPU per repetition (ms)                    | 1,060 (1,030 to 1,150)    | 210 (200 to 230), **0.20x**                    |
| upload-job            | peak memory (MiB)                          | 220 (217 to 223)          | 63.8 (62.9 to 64.6), **0.29x**                 |
| upload-job            | peak memory without plugin processes (MiB) | 192 (188 to 195)          | 26.8 (26.7 to 26.8), **0.14x**                 |
| many-jobs             | ms (ms)                                    | 5,723 (5,667 to 5,757)    | 372 (362 to 385), **0.07x**                    |
| many-jobs             | CPU per repetition (ms)                    | 12,870 (12,820 to 12,990) | 1,045 (1,010 to 1,070), **0.08x**              |
| many-jobs             | peak memory (MiB)                          | 321 (316 to 325)          | 67.8 (66.8 to 68.7), **0.21x**                 |
| many-jobs             | peak memory without plugin processes (MiB) | 298 (293 to 303)          | 33.2 (32.5 to 33.9), **0.11x**                 |

## Details

| Scenario              | Measure                                          | Node core                             | Rust core, Rust worker, no response validation   |
| --------------------- | ------------------------------------------------ | ------------------------------------- | ------------------------------------------------ |
| cold-start            | stopMs (ms)                                      | 17.7 (17.3 to 17.9)                   | 13.7 (13.6 to 13.9), **0.77x**                   |
| cold-start            | processes (count)                                | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| cold-start            | pssMiB (MiB)                                     | 126 (125 to 128)                      | 18.8 (18.7 to 20.7), **0.15x**                   |
| cold-start            | rssMiB (MiB)                                     | 151 (151 to 153)                      | 20.5 (20.4 to 22.4), **0.14x**                   |
| list-small            | bytes (B)                                        | 1,707,857 (1,707,857 to 1,707,857)    | 1,707,857 (1,707,857 to 1,707,857), **1.00x**    |
| list-small            | idle memory before (MiB)                         | 127 (127 to 128)                      | 18.7 (18.6 to 18.7), **0.15x**                   |
| list-small            | idle memory after (MiB)                          | 175 (175 to 176)                      | 19.3 (19.2 to 19.4), **0.11x**                   |
| list-small            | peak memory of server (MiB)                      | 175 (175 to 176)                      | 19.3 (19.2 to 19.4), **0.11x**                   |
| list-small            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-small            | CPU of server, all repetitions (ms)              | 1,660 (1,660 to 1,660)                | 35.0 (30.0 to 40.0), **0.02x**                   |
| list-large            | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large            | idle memory before (MiB)                         | 306 (291 to 321)                      | 44.9 (44.8 to 45.0), **0.15x**                   |
| list-large            | idle memory after (MiB)                          | 417 (388 to 445)                      | 84.1 (84.0 to 84.3), **0.20x**                   |
| list-large            | peak memory of server (MiB)                      | 430 (415 to 445)                      | 96.1 (93.1 to 99.2), **0.22x**                   |
| list-large            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large            | CPU of server, all repetitions (ms)              | 16,100 (16,070 to 16,130)             | 395 (380 to 410), **0.02x**                      |
| list-large-first-page | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-first-page | idle memory before (MiB)                         | 381 (353 to 409)                      | 84.1 (84.1 to 84.2), **0.22x**                   |
| list-large-first-page | idle memory after (MiB)                          | 421 (372 to 471)                      | 84.3 (84.3 to 84.3), **0.20x**                   |
| list-large-first-page | peak memory of server (MiB)                      | 488 (471 to 506)                      | 119 (119 to 119), **0.24x**                      |
| list-large-first-page | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-first-page | CPU of server, all repetitions (ms)              | 16,105 (16,010 to 16,200)             | 390 (390 to 390), **0.02x**                      |
| list-large-paged      | bytes (B)                                        | 17,277,857 (17,277,857 to 17,277,857) | 17,277,857 (17,277,857 to 17,277,857), **1.00x** |
| list-large-paged      | pages (count)                                    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | idle memory before (MiB)                         | 377 (356 to 398)                      | 84.3 (84.2 to 84.4), **0.22x**                   |
| list-large-paged      | idle memory after (MiB)                          | 516 (510 to 523)                      | 15.8 (15.7 to 15.9), **0.03x**                   |
| list-large-paged      | peak memory of server (MiB)                      | 581 (578 to 585)                      | 115 (111 to 119), **0.20x**                      |
| list-large-paged      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-paged      | CPU of server, all repetitions (ms)              | 15,930 (15,780 to 16,080)             | 400 (400 to 400), **0.03x**                      |
| list-large-filter     | bytes (B)                                        | 1,978 (1,978 to 1,978)                | 1,978 (1,978 to 1,978), **1.00x**                |
| list-large-filter     | matches (count)                                  | 11.0 (11.0 to 11.0)                   | 11.0 (11.0 to 11.0), **1.00x**                   |
| list-large-filter     | idle memory before (MiB)                         | 401 (389 to 414)                      | 25.0 (25.0 to 25.0), **0.06x**                   |
| list-large-filter     | idle memory after (MiB)                          | 442 (370 to 514)                      | 25.2 (25.1 to 25.3), **0.06x**                   |
| list-large-filter     | peak memory of server (MiB)                      | 464 (414 to 514)                      | 50.5 (50.4 to 50.6), **0.11x**                   |
| list-large-filter     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| list-large-filter     | CPU of server, all repetitions (ms)              | 15,295 (15,170 to 15,420)             | 230 (230 to 230), **0.02x**                      |
| copy-small-files      | planMs (ms)                                      | 2.2 (2.0 to 2.3)                      | 0.9 (0.9 to 1.2), **0.43x**                      |
| copy-small-files      | filesPerSecond (1/s)                             | 3,595 (3,471 to 3,617)                | 7,520 (7,457 to 7,542), **2.09x**                |
| copy-small-files      | idle memory before (MiB)                         | 387 (315 to 458)                      | 28.3 (28.3 to 28.3), **0.07x**                   |
| copy-small-files      | idle memory after (MiB)                          | 261 (249 to 272)                      | 19.3 (19.2 to 19.3), **0.07x**                   |
| copy-small-files      | peak memory of server (MiB)                      | 387 (316 to 459)                      | 28.6 (28.4 to 28.8), **0.07x**                   |
| copy-small-files      | peak memory of worker (MiB)                      | 114 (112 to 116)                      | 11.6 (11.6 to 11.6), **0.10x**                   |
| copy-small-files      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-small-files      | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-small-files      | CPU of server, all repetitions (ms)              | 2,195 (2,060 to 2,330)                | 3,240 (3,240 to 3,240), **1.48x**                |
| copy-small-files      | CPU of worker, all repetitions (ms)              | 8,215 (8,180 to 8,250)                | 3,805 (3,800 to 3,810), **0.46x**                |
| copy-big-file         | mibPerSecond (MiB/s)                             | 1,023 (753 to 1,126)                  | 4,653 (4,522 to 4,695), **4.55x**                |
| copy-big-file         | idle memory before (MiB)                         | 225 (177 to 272)                      | 19.0 (18.7 to 19.3), **0.08x**                   |
| copy-big-file         | idle memory after (MiB)                          | 174 (168 to 179)                      | 17.6 (17.5 to 17.8), **0.10x**                   |
| copy-big-file         | peak memory of server (MiB)                      | 226 (179 to 272)                      | 19.0 (18.8 to 19.3), **0.08x**                   |
| copy-big-file         | peak memory of worker (MiB)                      | 107 (107 to 107)                      | 5.5 (5.4 to 5.6), **0.05x**                      |
| copy-big-file         | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-big-file         | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| copy-big-file         | CPU of server, all repetitions (ms)              | 65.0 (40.0 to 90.0)                   | 25.0 (20.0 to 30.0), **0.38x**                   |
| copy-big-file         | CPU of worker, all repetitions (ms)              | 7,050 (6,860 to 7,240)                | 1,135 (1,110 to 1,160), **0.16x**                |
| move-within-root      | planMs (ms)                                      | 2.0 (1.9 to 2.4)                      | 1.1 (1.0 to 1.3), **0.55x**                      |
| move-within-root      | filesPerSecond (1/s)                             | 165,175 (160,591 to 168,843)          | 1,881,004 (1,541,361 to 1,950,102), **11.39x**   |
| move-within-root      | idle memory before (MiB)                         | 174 (169 to 179)                      | 17.8 (17.6 to 17.9), **0.10x**                   |
| move-within-root      | idle memory after (MiB)                          | 174 (169 to 179)                      | 17.9 (17.7 to 18.1), **0.10x**                   |
| move-within-root      | peak memory of server (MiB)                      | 174 (169 to 179)                      | 17.9 (17.8 to 18.1), **0.10x**                   |
| move-within-root      | peak memory of worker (MiB)                      | 36.2 (35.2 to 37.2)                   | -                                                |
| move-within-root      | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-within-root      | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | -                                                |
| move-within-root      | CPU of server, all repetitions (ms)              | 25.0 (20.0 to 30.0)                   | 10.0 (10.0 to 10.0), **0.40x**                   |
| move-within-root      | CPU of worker, all repetitions (ms)              | 90.0 (80.0 to 100)                    | -                                                |
| move-across-roots     | planMs (ms)                                      | 2.0 (1.9 to 2.7)                      | 1.0 (1.0 to 1.3), **0.53x**                      |
| move-across-roots     | filesPerSecond (1/s)                             | 163,535 (156,836 to 165,309)          | 1,998,882 (1,942,167 to 2,079,577), **12.22x**   |
| move-across-roots     | idle memory before (MiB)                         | 174 (169 to 179)                      | 17.9 (17.7 to 18.1), **0.10x**                   |
| move-across-roots     | idle memory after (MiB)                          | 174 (170 to 179)                      | 17.7 (17.6 to 17.8), **0.10x**                   |
| move-across-roots     | peak memory of server (MiB)                      | 174 (170 to 179)                      | 18.0 (17.8 to 18.2), **0.10x**                   |
| move-across-roots     | peak memory of worker (MiB)                      | 35.0 (34.1 to 35.9)                   | -                                                |
| move-across-roots     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| move-across-roots     | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | -                                                |
| move-across-roots     | CPU of server, all repetitions (ms)              | 20.0 (20.0 to 20.0)                   | 15.0 (10.0 to 20.0), **0.75x**                   |
| move-across-roots     | CPU of worker, all repetitions (ms)              | 75.0 (70.0 to 80.0)                   | -                                                |
| delete-small-files    | planMs (ms)                                      | 1.9 (1.7 to 2.2)                      | 0.9 (0.7 to 1.0), **0.47x**                      |
| delete-small-files    | filesPerSecond (1/s)                             | 23,579 (23,152 to 24,020)             | 88,395 (79,729 to 92,829), **3.75x**             |
| delete-small-files    | idle memory before (MiB)                         | 174 (170 to 179)                      | 17.8 (17.7 to 18.0), **0.10x**                   |
| delete-small-files    | idle memory after (MiB)                          | 174 (170 to 179)                      | 18.1 (17.9 to 18.2), **0.10x**                   |
| delete-small-files    | peak memory of server (MiB)                      | 174 (170 to 179)                      | 18.1 (17.9 to 18.2), **0.10x**                   |
| delete-small-files    | peak memory of worker (MiB)                      | 91.0 (91.0 to 91.1)                   | 11.4 (11.3 to 11.4), **0.13x**                   |
| delete-small-files    | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| delete-small-files    | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| delete-small-files    | CPU of server, all repetitions (ms)              | 20.0 (20.0 to 20.0)                   | 10.0 (10.0 to 10.0), **0.50x**                   |
| delete-small-files    | CPU of worker, all repetitions (ms)              | 1,350 (1,340 to 1,360)                | 140 (100 to 180), **0.10x**                      |
| checksum-big-file     | mibPerSecond (MiB/s)                             | 204 (202 to 206)                      | 200 (193 to 202), **0.98x**                      |
| checksum-big-file     | idle memory before (MiB)                         | 202 (197 to 206)                      | 59.1 (59.0 to 59.2), **0.29x**                   |
| checksum-big-file     | idle memory after (MiB)                          | 202 (197 to 206)                      | 59.3 (59.3 to 59.4), **0.29x**                   |
| checksum-big-file     | peak memory of server (MiB)                      | 169 (164 to 174)                      | 20.1 (19.9 to 20.3), **0.12x**                   |
| checksum-big-file     | peak memory of plugin-host (MiB)                 | 33.1 (32.8 to 33.5)                   | 39.2 (39.0 to 39.5), **1.18x**                   |
| checksum-big-file     | peak memory of worker (MiB)                      | 71.6 (71.2 to 72.1)                   | 5.2 (5.2 to 5.2), **0.07x**                      |
| checksum-big-file     | peak memory of plugin-sandbox (MiB)              | 106 (106 to 107)                      | 113 (112 to 114), **1.06x**                      |
| checksum-big-file     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of worker (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | most processes of plugin-sandbox (count)         | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| checksum-big-file     | CPU of server, all repetitions (ms)              | 50.0 (50.0 to 50.0)                   | 30.0 (30.0 to 30.0), **0.60x**                   |
| checksum-big-file     | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| checksum-big-file     | CPU of worker, all repetitions (ms)              | 5,190 (5,150 to 5,230)                | 4,335 (4,330 to 4,340), **0.84x**                |
| checksum-big-file     | CPU of plugin-sandbox, all repetitions (ms)      | 16,275 (16,260 to 16,290)             | 16,935 (16,840 to 17,030), **1.04x**             |
| download-big-file     | firstByteMs (ms)                                 | 4.5 (4.3 to 4.9)                      | 1.6 (1.6 to 1.7), **0.36x**                      |
| download-big-file     | mibPerSecond (MiB/s)                             | 2,326 (2,293 to 2,374)                | 3,696 (3,681 to 3,723), **1.59x**                |
| download-big-file     | idle memory before (MiB)                         | 198 (197 to 199)                      | 60.2 (60.2 to 60.3), **0.30x**                   |
| download-big-file     | idle memory after (MiB)                          | 243 (241 to 245)                      | 59.9 (59.7 to 60.2), **0.25x**                   |
| download-big-file     | peak memory of server (MiB)                      | 210 (207 to 213)                      | 21.0 (20.7 to 21.2), **0.10x**                   |
| download-big-file     | peak memory of plugin-host (MiB)                 | 33.1 (32.8 to 33.5)                   | 39.2 (39.0 to 39.5), **1.18x**                   |
| download-big-file     | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| download-big-file     | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| download-big-file     | CPU of server, all repetitions (ms)              | 2,550 (2,520 to 2,580)                | 1,170 (1,160 to 1,180), **0.46x**                |
| download-big-file     | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| upload-put            | mibPerSecond (MiB/s)                             | 714 (640 to 733)                      | 3,728 (3,694 to 3,769), **5.22x**                |
| upload-put            | idle memory before (MiB)                         | 222 (219 to 225)                      | 62.1 (60.9 to 63.4), **0.28x**                   |
| upload-put            | idle memory after (MiB)                          | 218 (215 to 221)                      | 63.8 (63.0 to 64.6), **0.29x**                   |
| upload-put            | peak memory of server (MiB)                      | 189 (186 to 193)                      | 27.0 (26.1 to 27.9), **0.14x**                   |
| upload-put            | peak memory of plugin-host (MiB)                 | 33.1 (32.8 to 33.5)                   | 39.2 (39.0 to 39.5), **1.18x**                   |
| upload-put            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-put            | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-put            | CPU of server, all repetitions (ms)              | 3,205 (3,190 to 3,220)                | 615 (610 to 620), **0.19x**                      |
| upload-put            | CPU of plugin-host, all repetitions (ms)         | 25.0 (20.0 to 30.0)                   | 0.0 (0.0 to 0.0), **0.00x**                      |
| upload-job            | mibPerSecond (MiB/s)                             | 701 (624 to 708)                      | 3,653 (3,027 to 3,662), **5.21x**                |
| upload-job            | idle memory before (MiB)                         | 219 (217 to 222)                      | 62.2 (59.9 to 64.6), **0.28x**                   |
| upload-job            | idle memory after (MiB)                          | 220 (217 to 223)                      | 59.8 (59.6 to 59.9), **0.27x**                   |
| upload-job            | peak memory of server (MiB)                      | 192 (188 to 195)                      | 26.8 (26.7 to 26.8), **0.14x**                   |
| upload-job            | peak memory of plugin-host (MiB)                 | 28.6 (28.1 to 29.1)                   | 37.7 (36.4 to 39.0), **1.32x**                   |
| upload-job            | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-job            | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| upload-job            | CPU of server, all repetitions (ms)              | 3,225 (3,210 to 3,240)                | 635 (620 to 650), **0.20x**                      |
| upload-job            | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 20.0 (20.0 to 20.0)                              |
| many-jobs             | submitMs (ms)                                    | 312 (299 to 335)                      | 156 (147 to 163), **0.50x**                      |
| many-jobs             | jobsPerSecond (1/s)                              | 34.9 (34.7 to 35.3)                   | 537 (520 to 553), **15.38x**                     |
| many-jobs             | eventsPerSecond (1/s)                            | 210 (208 to 212)                      | 3,224 (3,121 to 3,317), **15.38x**               |
| many-jobs             | idle memory before (MiB)                         | 239 (235 to 243)                      | 62.2 (62.0 to 62.4), **0.26x**                   |
| many-jobs             | idle memory after (MiB)                          | 268 (263 to 273)                      | 60.5 (58.5 to 62.4), **0.23x**                   |
| many-jobs             | peak memory of server (MiB)                      | 239 (234 to 245)                      | 28.6 (28.3 to 28.9), **0.12x**                   |
| many-jobs             | peak memory of plugin-host (MiB)                 | 28.6 (28.1 to 29.1)                   | 34.7 (34.4 to 34.9), **1.21x**                   |
| many-jobs             | peak memory of worker (MiB)                      | 65.1 (64.7 to 65.6)                   | 4.9 (4.3 to 5.6), **0.08x**                      |
| many-jobs             | peak memory of starting-or-exiting (MiB)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| many-jobs             | most processes of server (count)                 | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of plugin-host (count)            | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | most processes of worker (count)                 | 2.0 (2.0 to 2.0)                      | 1.5 (1.0 to 2.0), **0.75x**                      |
| many-jobs             | most processes of starting-or-exiting (count)    | 1.0 (1.0 to 1.0)                      | 1.0 (1.0 to 1.0), **1.00x**                      |
| many-jobs             | CPU of server, all repetitions (ms)              | 2,470 (2,440 to 2,500)                | 1,855 (1,820 to 1,890), **0.75x**                |
| many-jobs             | CPU of plugin-host, all repetitions (ms)         | 0.0 (0.0 to 0.0)                      | 0.0 (0.0 to 0.0)                                 |
| many-jobs             | CPU of worker, all repetitions (ms)              | 6,300 (6,230 to 6,370)                | 0.0 (0.0 to 0.0), **0.00x**                      |
| many-jobs             | CPU of starting-or-exiting, all repetitions (ms) | 210 (210 to 210)                      | 0.0 (0.0 to 0.0), **0.00x**                      |
