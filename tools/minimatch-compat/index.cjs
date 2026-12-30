// eslint-disable-next-line @typescript-eslint/no-require-imports -- Plugin ESLint lama membutuhkan ekspor CommonJS sinkron.
const api = require("minimatch");
// Dukung pemanggilan langsung dan akses ke kelas .Minimatch.
module.exports = Object.assign((...args) => api.minimatch(...args), api);
