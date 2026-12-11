// AWS Lambda entry point (Function URL). Same Express app as server.js.
import serverless from 'serverless-http';
import app from './server.js';

export const handler = serverless(app, { binary: ['audio/*', 'image/*', 'font/*', 'application/octet-stream'] });
