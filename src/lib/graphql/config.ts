export const GRAPHQL_BASE_URL =
  (import.meta.env.VITE_FLEET_ANALYTICS_API_URL as string | undefined) ||
  "https://fleet-analytics-api.transvolt.org";
// export const GRAPHQL_BASE_URL = "http://localhost:8123";
export const GRAPHQL_API_URL = `${GRAPHQL_BASE_URL}/graphql`;
