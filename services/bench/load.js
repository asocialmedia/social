import { check } from "k6";
import http from "k6/http";

export const options = {
  vus: Number(__ENV.VUS || 4),
  duration: __ENV.DURATION || "10s",
  thresholds: { checks: ["rate==1"], http_req_failed: ["rate==0"] },
};
const image = __ENV.IMAGE ? open(__ENV.IMAGE, "b") : null;
const rows = Array.from({ length: 500 }, (_, i) => [
  i % 53,
  [i % 13],
  [i % 117],
]);
const port = Number(__ENV.PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
  throw new Error("Local PORT required");
}
export default function loadWorker() {
  rows[0][0] = (__ITER * 31 + __VU) % 65_536;
  const payload =
    image ||
    JSON.stringify({
      config: { pageSize: 20, maxSingleTopicShare: 0.45 },
      rows,
    });
  const response = http.post(
    `http://127.0.0.1:${port}${image ? "/v1/classify" : "/v1/rank"}`,
    payload,
    {
      headers: {
        Authorization: `Bearer ${__ENV.TOKEN}`,
        "Content-Type": image ? "image/jpeg" : "application/json",
      },
      redirects: 0,
    }
  );
  check(response, {
    valid: (r) =>
      r.status === 200 &&
      (image
        ? r.json("label") === "SFW"
        : new Set(r.json()).size === rows.length),
  });
}
