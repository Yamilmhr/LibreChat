export { createFollowUpsService } from './service';
export { parseFollowUps, buildFollowUpsPrompt, DEFAULT_FOLLOW_UPS_PROMPT } from './prompt';
export { createFollowUpsRouter, followUpsCapabilities, readFollowUpsConfig } from './handler';
export type {
  FollowUpsDeps,
  FollowUpsResult,
  FollowUpsService,
  FollowUpsErrorCode,
} from './service';
export type { FollowUpsRouterDeps } from './handler';
