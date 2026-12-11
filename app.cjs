// Startup file for cPanel's Application Manager (Phusion Passenger), which loads apps with require().
// server.js is an ES module, so load it with import(). Locally, use `npm start` or start.bat instead.
import('./server.js').catch((err) => {
  console.error(err);
  process.exit(1);
});
