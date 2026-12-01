/**
 * Who sits at a side of the table, as the game shows them (in the presentation of the players, later
 * in the match). Humans come from their profile, the bot is named by the page that plays it, an online
 * opponent would be one more human: the board does not care which.
 */
export interface GamePlayer {
  kind: 'human' | 'bot';
  /** `null`: no name to show (a person who is not signed in: the UI says "Guest"). */
  name: string | null;
  avatarUrl: string | null;
}
