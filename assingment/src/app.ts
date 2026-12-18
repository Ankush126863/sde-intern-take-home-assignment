import express from "express";
import type { Express } from "express";
import { DataService } from "./data/data.service.js";
import { errorMiddleware } from "./middleware/error.middleware.js";
import { createToolsRouter } from "./routes/tools.routes.js";
import { ActionService } from "./services/action.service.js";
import { AuthorizationService } from "./services/authorization.service.js";
import { FaqService } from "./services/faq.service.js";
import { ProgressService } from "./services/progress.service.js";
import { RoadmapService } from "./services/roadmap.service.js";
import { SessionService } from "./services/session.service.js";
import { StudentService } from "./services/student.service.js";
import { errorResponse } from "./utils/response.utils.js";

export function createApp(customDataService?: DataService): {
  app: Express;
  dataService: DataService;
} {
  const dataService = customDataService ?? new DataService();
  const authService = new AuthorizationService(dataService);

  const studentService = new StudentService(authService);
  const roadmapService = new RoadmapService(dataService, authService);
  const sessionService = new SessionService(dataService, authService);
  const progressService = new ProgressService(dataService, authService);
  const faqService = new FaqService(dataService, authService);
  const actionService = new ActionService(dataService, authService);

  const app = express();
  app.use(express.json());

  app.use(
    "/",
    createToolsRouter({
      dataService,
      studentService,
      roadmapService,
      sessionService,
      progressService,
      faqService,
      actionService,
    })
  );

  app.use((_req, res) => {
    res
      .status(404)
      .json(errorResponse("not_found", "Requested endpoint does not exist."));
  });

  app.use(errorMiddleware);

  return { app, dataService };
}
