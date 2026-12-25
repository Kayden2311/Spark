/** Where the API listens, as seen from the Next server, without a slash at the end. `next build` fixes it for the /api proxy. */
export const apiOrigin = () => (process.env.SPARK_API_ORIGIN || "http://127.0.0.1:4000").replace(/\/+$/u, "");
