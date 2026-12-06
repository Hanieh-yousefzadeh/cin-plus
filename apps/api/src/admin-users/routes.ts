import express, { type RequestHandler } from 'express';
import { requireAdminSession } from '../admin-auth/routes.js';
import { deleteUserAccount, setUserBlocked } from './service.js';

const accountId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const adminUsersRouter = express.Router();

adminUsersRouter.use((_request, response, next) => {
  response.set('Cache-Control', 'no-store');
  next();
});

function changeAccountStatus(operation: typeof deleteUserAccount): RequestHandler {
  return async (request, response) => {
    const userId = request.params.userId;
    if (typeof userId !== 'string' || !accountId.test(userId)) {
      response.status(400).json({ error: 'Invalid user account ID.' });
      return;
    }
    const { getDatabase } = await import('../database.js');
    const result = await operation(getDatabase(), response.locals.adminSession, userId);
    switch (result) {
      case 'unauthorized': response.status(401).json({ error: 'Authentication failed.' }); return;
      case 'missing': response.status(404).json({ error: 'User account not found.' }); return;
      case 'conflict': response.status(409).json({ error: 'User account status cannot be changed.' }); return;
      case 'updated': response.status(204).end();
    }
  };
}

adminUsersRouter.post('/:userId/block', requireAdminSession, changeAccountStatus((db, session, id) => setUserBlocked(db, session, id, true)));
adminUsersRouter.post('/:userId/unblock', requireAdminSession, changeAccountStatus((db, session, id) => setUserBlocked(db, session, id, false)));

adminUsersRouter.delete('/:userId', requireAdminSession, changeAccountStatus(deleteUserAccount));
