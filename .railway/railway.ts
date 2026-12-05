// Railway infrastructure for the Swaggers staff portal (one service + one volume).
// Preview with `railway config plan`, apply with `railway config apply`.
// Variables (secrets, SMTP, BASE_URL…) are NOT managed here: set them with `railway variables`.
import { defineRailway, project, service, volume } from "railway/iac";

// Europe West (Amsterdam): the closest Railway region to Ghana.
const REGION = "ams";

export default defineRailway(() => {
  // SQLite database, uploads and nightly backups live here (mounted at /data).
  const data = volume("swaggers-oms-volume", {
    region: REGION,
    sizeMB: 500,
    allowOnlineResize: true,
    alerts: { usage: { "80": {}, "95": {}, "100": {} } },
  });

  const app = service("swaggers-oms", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/healthz",
    healthcheckTimeout: 120,
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 10,
    // Exactly one replica: SQLite allows a single writer.
    replicas: { [REGION]: 1 },
    volumeMounts: { "/data": data },
  });

  return project("swaggers-oms", {
    variables: { managed: false },
    resources: [app, data],
  });
});
