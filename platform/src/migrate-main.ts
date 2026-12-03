// The entry file of the one-shot cubebi-migrate container (`node dist/migrate-main.js`, docker-compose.yml). It
// always runs the runner and exits with its status, however it is started (no check of the path it was started
// by), so the container can never exit 0 having done nothing.
import { main } from './migrate.js';

void main().then((code) => process.exit(code));
