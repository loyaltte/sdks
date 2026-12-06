// A stand-in for Express for the server SDK samples (run-node-sdk.mts): it records the routes the samples register,
// so the runner can call them. Not a web server.
export const routes = new Map();
const app = {
  use() {},
  post(path, ...handlers) {
    routes.set(path, handlers);
  },
};
export default function express() {
  return app;
}
express.json = () => function json() {};
express.raw = () => function raw() {};
