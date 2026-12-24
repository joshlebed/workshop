import { useEffect, useRef } from "react";
import type { ViewInstance } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import type { PendingScore } from "../../lib/pendingScores";
import { boardLandingOffset, landingDone, landingShown, landsOn } from "../../lib/scoreLanding";
import { useScoreLanding } from "../../state/scoreLanding";

/** Scrolls the board to the standings, and my row in them, after I post here. */
export function useBoardLanding({
  gameId,
  gameUrl,
  date,
  pending,
  fetching,
  bottomInset,
}: {
  gameId: string | undefined;
  gameUrl: string | undefined;
  date: string;
  pending: readonly PendingScore[];
  /** The board is being read again. */
  fetching: boolean;
  bottomInset: number;
}) {
  const scroll = useRef<KeyboardAwareScrollViewRef>(null);
  const standings = useRef<ViewInstance>(null);
  const myRow = useRef<ViewInstance>(null);
  const viewport = useRef(0);
  const lastOffset = useRef<number | null>(null);
  const { landing, arrive, end, userScroll } = useScoreLanding();
  const here =
    landing &&
    gameId &&
    landing.write.periodKey === date &&
    landsOn(landing, gameId, gameUrl) &&
    landingShown(landing, pending)
      ? landing
      : null;

  // No dependency list: my row mounts whenever the board has loaded, and can
  // move until the landing is done. Only a new position scrolls.
  useEffect(() => {
    const content = scroll.current?.getInnerViewRef();
    const row = myRow.current;
    if (!here) lastOffset.current = null;
    if (!here || !content || !row || !standings.current) return;
    const animated = arrive(here);
    standings.current.measureLayout(content, (_x, standingsTop) =>
      row.measureLayout(content, (_rx, rowTop, _w, rowHeight) => {
        const y = boardLandingOffset({
          standingsTop,
          rowTop,
          rowHeight,
          viewport: viewport.current - bottomInset,
        });
        if (y === lastOffset.current) return;
        lastOffset.current = y;
        scroll.current?.scrollTo({ y, animated });
      }),
    );
    if (landingDone(here, fetching)) end(here);
  });

  return {
    scroll,
    standings,
    myRow,
    userScroll,
    onViewport: (height: number) => {
      viewport.current = height;
    },
  };
}
