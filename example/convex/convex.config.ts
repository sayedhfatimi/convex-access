import { defineApp } from "convex/server";
import access from "../../src/component/convex.config.js";

const app = defineApp();
app.use(access);

export default app;
