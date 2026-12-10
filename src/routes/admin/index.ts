import { Router } from 'express';
import { requireAdmin } from '../../middleware/adminAuth.js';
import { adminAiRouter, aiUsageHandler } from '../adminAi.routes.js';
import { adminPipedHostsRouter } from '../adminPipedHosts.routes.js';
import { loginRouter, accountRouter } from './auth.js';
import { settingsRouter } from './settings.js';
import { analyticsRouter } from './analytics.js';
import { errorsRouter } from './errors.js';

// The admin page's API (/admin on the web build). Every route but /login needs an admin token.
// Admins are rows in users with role 'admin'; the app's own login refuses them.
export const adminRouter = Router();

adminRouter.use(loginRouter);

adminRouter.use(requireAdmin);

// AI providers (adminAi.routes.ts); their usage is with the other analytics below.
adminRouter.use('/ai', adminAiRouter);
adminRouter.get('/analytics/ai', aiUsageHandler);
// The phones hosting Piped (adminPipedHosts.routes.ts).
adminRouter.use('/piped-hosts', adminPipedHostsRouter);

adminRouter.use(settingsRouter);
adminRouter.use(accountRouter);
adminRouter.use(analyticsRouter);
adminRouter.use(errorsRouter);
