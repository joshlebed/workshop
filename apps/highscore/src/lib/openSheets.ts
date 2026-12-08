// How many HighScore sheets are on screen right now. Every sheet in the app is
// the theme `Sheet` (one RN `Modal`, iOS and web), which reports here while its
// Modal is shown, exit animation included. Things that open themselves (the
// pokes v2 launch prompt) read it so they never land on top of a sheet the
// player opened.

let open = 0;

/** A sheet's Modal is up. Call the returned function once it is gone. */
export function noteSheetShown(): () => void {
  open += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    open = Math.max(0, open - 1);
  };
}

export function openSheetCount(): number {
  return open;
}
