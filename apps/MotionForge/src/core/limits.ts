// How large pictures may be. A canvas holds 16,384 px a side on any graphics card in use; a browser gets the older, more
// careful limit.
import { native } from '@forge/desktop';

/** The largest side of a composition, a frame or a sheet. */
export const MAX_SIDE = native() ? 16384 : 4096;
