"use client";

// "Anotar rápido" de Inicio (capture-actions.ts), con la cola sin conexión: no se repite si se reintenta.
import { captureQuick as _captureQuick } from "../capture-actions";
import { queueable } from "./queue";

export const captureQuick = queueable("capture.captureQuick", _captureQuick, { once: true });
