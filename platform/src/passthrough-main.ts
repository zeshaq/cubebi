import { createPassthrough } from './passthrough.js';

try {
  const { server, listenPort, close } = createPassthrough(process.argv.slice(2), process.env);
  const stop = () => {
    void close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.on('error', () => {
    console.error('Passthrough listener failed');
    process.exitCode = 1;
    void close();
  });
  server.listen(listenPort, '0.0.0.0');
} catch {
  console.error('Invalid passthrough configuration');
  process.exitCode = 1;
}
