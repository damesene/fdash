/**
 * Names that are hard to show or to write in an address, among them one with a colon and one whose
 * bytes are not UTF-8 (`bad<0xFF>.txt`). Windows cannot store them, so it gets the nearest it can.
 */
const WINDOWS = process.platform === "win32";

export const COLON_NAME = WINDOWS ? "colon name.txt" : "colon: name.txt";
export const RAW_NAME = WINDOWS
  ? Buffer.from("bad_xFF.txt")
  : Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74]);
/** A folder name with characters an address must escape; Windows cannot store its `?`. */
export const ADDRESS_NAME = WINDOWS ? "50% off #1 žluť" : "50% off #1? žluť";
/** {@link ADDRESS_NAME} as the page's address carries it. */
export const ADDRESS_NAME_ESCAPED = WINDOWS
  ? "50%2525%20off%20%231%20%C5%BElu%C5%A5"
  : "50%2525%20off%20%231%3F%20%C5%BElu%C5%A5";

/** How fdash shows {@link RAW_NAME}. */
export const RAW_NAME_SHOWN = WINDOWS ? "bad_xFF.txt" : "bad\\xFF.txt";
