// Runs the whole app against a pretend Hevy account. No keys needed, and nothing real is touched.
import { startMock, useMock } from '../test/mock.js';
import { startServer } from './dev-server.js';

useMock(3999);
const { state } = await startMock(3999);
state.aiDelay = 1500;
await startServer(3000);
console.log('Demo running at http://localhost:3000 (pretend Hevy account, the same example answer for every photo)');
