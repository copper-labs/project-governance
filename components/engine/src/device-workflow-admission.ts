import { dirname } from "node:path";
import { assertAndroidAppSession } from "./android-app-session.ts";
import { observeDeviceHandoff, retiredDeviceAuthority } from "./device-custody.ts";
import { digest } from "./core.ts";
import { DeviceBusy, type Lease } from "./resources.ts";
import type { ExecutionOptions } from "./workflow-executor.ts";
import type { WorkflowRun, WorkflowStore } from "./workflow-store.ts";
import { validateInputs, type RunBinding } from "./workflow-types.ts";

/** Waiting has no execution authority. Only the original, still-current action may claim the whole set. */
export async function admitDevice(store:WorkflowStore,pending:WorkflowRun,options:ExecutionOptions,owner:string,deadline:number) {
  const {id}=pending, recipe=pending.binding.recipe, binding=digest(pending.binding);
  let run:WorkflowRun,retained:Lease[]=[];
  options.registry.enqueue(id, store.path, binding, recipe.resources, deadline);
  while (true) {
    const current = store.read(id);
    if (current.state !== "queued") throw Error("Device workflow already dispatched");
    try {
      if (current.cancelRequested || Date.now() >= deadline) throw Error(current.cancelRequested ? "Device wait cancelled" : "Device wait expired");
      store.assertWaitAuthority(current.binding);
      const source = recipe.takeCustodyFrom, registry = options.registry;
      const inherited = !!source && registry.receivedDevice(id);
      const offer = source && !inherited ? store.deviceOffer(source,id) : null;
      if (source && !inherited && !offer) {
        const donor=store.read(source);
        if (!donor.owner || donor.state!=="unknown") throw Error("Live handoff donor is unavailable");
        const original=registry.originalLeases(source,donor.owner);
        if (digest(original.map(l=>l.resource).sort())!==digest([...recipe.resources].sort())) throw Error("Donor no longer holds the selected pair");
        for (const lease of original) registry.assertHeld(lease);
        throw new DeviceBusy(source);
      }
      const blocker = registry.deviceBlocker(id);
      if (!source && blocker) throw new DeviceBusy(blocker);
      assertAndroidAppSession(recipe);
      if (!validateInputs(recipe)) throw Error("Device workflow inputs changed");
      const custody = offer ? await observeDeviceHandoff(store,registry,current,dirname(dirname(options.commandsDirectory)),String(offer.archive),options.deviceProbe) : null;
      run = store.claim(id, current.revision, owner, () => {
        if (custody && offer && source) {
          if (offer.subject !== custody.subject || digest(offer.live)!==digest(custody.live) ||
              digest(store.deviceOffer(source,id))!==digest(offer)) throw Error("Device offer changed before acceptance");
          const authorization = offer.auth as RunBinding;
          if (authorization) {
            store.validateWorkflowBinding(authorization);
            if (!validateInputs(authorization.recipe)) throw Error("Original owning task offer inputs changed");
          } else if (!offer.retirement || retiredDeviceAuthority(store,custody.donor,current)!==offer.retirement) {
            throw Error("Original checkout retirement or task disposition changed");
          }
          custody.assertCurrent();
          retained=registry.inheritDevice(custody.leases,id,owner,binding,{subject:custody.subject,live:custody.live,offer:digest(offer)});
        } else if (inherited) {
          retained=registry.originalLeases(id,owner);
          for (const lease of retained) registry.assertHeld(lease);
        } else retained=registry.acquire(recipe.resources, owner, id, binding);
      });
      return {run,leases:retained};
    } catch (error) {
      if (error instanceof DeviceBusy) {
        store.recordDeviceWait(id, error.blocker);
        await new Promise(resolve => setTimeout(resolve, Math.min(500, Math.max(1, deadline - Date.now()))));
        continue;
      }
      // A prior grant can survive a worker crash between the two SQLite commits.
      // Only an untouched queued run can retire that exact grant without device observation.
      if (options.registry.receivedDevice(id)) {
        const leases=options.registry.originalLeases(id,owner);
        for (const lease of leases) options.registry.assertHeld(lease);
        const stopped=store.retainInheritedDevice(id,owner,binding,"Inherited device still held: "+String(error).slice(0,450));
        options.registry.finishWait(id,binding);
        return {run:stopped,leases};
      }
      const stopped = store.blockUnstarted(id, binding, String(error).slice(0, 512), () => {
        if (options.registry.inspect().some(lease => lease.operation === id && lease.state === "held")) {
          const original = options.registry.originalLeases(id,owner);
          options.registry.release(original,digest({id,binding,effects:"never-dispatched"}));
        }
      });
      options.registry.finishWait(id,binding);
      return {run:stopped,leases:[]};
    }
  }
}
