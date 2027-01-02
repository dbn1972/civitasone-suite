import type { Queue } from "@civitasone/queue";
import { registerMovementConsumers } from "./modules/movement/consumer.js";
import { registerRequestConsumers } from "./modules/request/consumer.js";
import { registerPreferenceConsumers } from "./modules/preference/consumer.js";
import { registerRunConsumers } from "./modules/run/consumer.js";
import { registerAssignmentConsumers } from "./modules/assignment/consumer.js";
import { registerOrderConsumers } from "./modules/order/consumer.js";
import { registerRelievingConsumers } from "./modules/relieving/consumer.js";
import { registerJoiningConsumers } from "./modules/joining/consumer.js";
import { registerAppealConsumers } from "./modules/appeal/consumer.js";

/** Every command consumer of the service — the worker and the integration tests register exactly this set. */
export function registerAllConsumers(queue: Queue): void {
  registerMovementConsumers(queue);
  registerRequestConsumers(queue);
  registerPreferenceConsumers(queue);
  registerRunConsumers(queue);
  registerAssignmentConsumers(queue);
  registerOrderConsumers(queue);
  registerRelievingConsumers(queue);
  registerJoiningConsumers(queue);
  registerAppealConsumers(queue);
}
