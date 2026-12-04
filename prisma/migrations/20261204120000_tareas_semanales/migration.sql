-- Tareas de todas las semanas (vuelven a Sin empezar cada lunes).
ALTER TABLE "PlanTask" ADD COLUMN     "weeklyReset" BOOLEAN NOT NULL DEFAULT false;
