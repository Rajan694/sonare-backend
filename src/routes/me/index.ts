import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { profileRouter } from './profile.js';
import { libraryRouter } from './library.js';
import { favouritesRouter } from './favourites.js';
import { followingRouter } from './following.js';
import { historyRouter } from './history.js';
import { playlistsRouter } from './playlists.js';
import { syncRouter } from './sync.js';
import { playerStateRouter } from './playerState.js';
import { queuesRouter } from './queues.js';
import { settingsRouter } from './settings.js';

export const meRouter = Router();

// Protect all /me routes with requireAuth
meRouter.use(requireAuth);

meRouter.use(profileRouter);
meRouter.use(libraryRouter);
meRouter.use(favouritesRouter);
meRouter.use(followingRouter);
meRouter.use(historyRouter);
meRouter.use(playlistsRouter);
meRouter.use(syncRouter);
meRouter.use(playerStateRouter);
meRouter.use(queuesRouter);
meRouter.use(settingsRouter);
