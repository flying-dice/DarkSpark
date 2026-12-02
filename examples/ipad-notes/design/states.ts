/**
 * The screens that define how Notes should look: the same names, sizes and `keys` the requirements' Swift
 * prototype renders (designs/002-notes-window.md). `keys` is the prototype's --keys script, which the web app's
 * demo mode (?demo=1&keys=…) understands too, so both sides draw the same state.
 */
export interface Screen {
  /** Output name; `-light` / `-dark` is appended. */
  name: string;
  width: number;
  height: number;
  keys: string;
}

const window = { width: 980, height: 640 };
const iphone = { width: 393, height: 852 };
const ipad = { width: 834, height: 1194 };
const min = { width: 360, height: 420 };

const wide = (name: string, keys: string): Screen => ({ name: `notes-${name}-window`, ...window, keys });

export const screens: Screen[] = [
  // The window, 980 by 640: three columns.
  { name: "notes-window", ...window, keys: "many,select:1" },
  wide("folder", "many,view:Work,select:3"),
  wide("search", "many,search:sourdough,select:4"),
  wide("deleted", "many,view:deleted,select:9"),
  wide("move", "many,select:2,menu:move"),
  wide("failed", "many,select:1,failed"),
  wide("toast", "many,toast:deleted"),
  wide("deletefolder", "many,view:Work,alert:deletefolder"),
  wide("forever", "many,view:deleted,select:9,alert:forever"),
  wide("newfolder-error", "many,newfolder-error"),
  wide("newnote", "many,newnote"),
  wide("empty", "empty"),
  wide("loadfail", "many,loadfail"),
  { name: "notes-window-longcontent", ...window, keys: "longcontent" },

  // An iPad 11" in portrait: the list and the note, with the folders over the list on demand.
  { name: "notes-ipad-11", ...ipad, keys: "many,select:1" },
  { name: "notes-overlay-ipad-11", ...ipad, keys: "many,select:1,sidebar" },

  // A phone: one column at a time.
  { name: "notes-iphone-sidebar", ...iphone, keys: "many,col:sidebar" },
  { name: "notes-iphone-list", ...iphone, keys: "many,view:all,col:content" },
  { name: "notes-iphone", ...iphone, keys: "many,select:1" },
  { name: "notes-iphone-empty", ...iphone, keys: "empty" },
  { name: "notes-iphone-search-none", ...iphone, keys: "many,search:zzzz" },

  // The smallest supported window, 360 by 420.
  { name: "notes-min", ...min, keys: "many,select:1" },
  { name: "notes-min-list", ...min, keys: "many,view:all,col:content" },
  { name: "notes-min-longcontent", ...min, keys: "longcontent" },
];

export const schemes = ["light", "dark"] as const;
