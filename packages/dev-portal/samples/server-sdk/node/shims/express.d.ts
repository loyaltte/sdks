// Just enough of Express for the samples to type-check without installing it. The real types come from @types/express.
declare module "express" {
  interface Request {
    session?: { customerId?: string };
    body: any;
    get(name: string): string | undefined;
  }
  interface Response {
    sendStatus(code: number): Response;
    set(name: string, value: string): Response;
    json(body: unknown): Response;
  }
  type Handler = (req: Request, res: Response) => unknown;
  interface App {
    use(handler: Handler): void;
    post(path: string, ...handlers: Handler[]): void;
  }
  function express(): App;
  namespace express {
    function json(): Handler;
    function raw(options: { type: string }): Handler;
  }
  export = express;
}
