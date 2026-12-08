import { DeviceHandoffBlocked } from "./workflow-types.ts";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { defaultDbPath } from "../../harness/src/store/location.ts";
import { checkRunRoot } from "./check-run.ts";
import { finishDeviceHandoff, offerDevice } from "./device-custody.ts";
import { narrativeFile } from "./narrative-inputs.ts";
import { ResourceRegistry } from "./resources.ts";
import { WorkflowStore } from "./workflow-store.ts";

export async function workflowDeviceOfferCommand(args:string[]) {
  const {values}=parseArgs({args,strict:true,allowPositionals:false,options:{
    receiver:{type:"string"},authorization:{type:"string"},archive:{type:"string"}}});
  if (!values.receiver || !values.archive) throw Error("Receiver and archived input root required");
  const receipt=values.authorization ? JSON.parse(narrativeFile(process.cwd(),values.authorization)) : null;
  if (values.authorization && (receipt?.status!=="bound" || !receipt.binding)) throw Error("Exact bound donor receipt required");
  const store=new WorkflowStore(realpathSync(defaultDbPath(process.cwd())));
  try {
    const registry=new ResourceRegistry();
    try {
      const receiver=store.read(values.receiver), workers=join(checkRunRoot(),"..","workflows");
      if (registry.receivedDevice(receiver.id)) {
        finishDeviceHandoff(store,registry,receiver,workers);
        return {transferred:true,donor:receiver.binding.recipe.takeCustodyFrom,receiver:receiver.id};
      }
      try { return await offerDevice(store,registry,values.receiver,workers,values.archive,receipt?.binding); }
      catch(error) {
        const reason=error instanceof DeviceHandoffBlocked ? error.message : "Check the exact task binding, archived inputs and current device evidence";
        store.recordDeviceOfferBlocker(receiver.id,reason);
        return {held:true,reason,receiver:receiver.id};
      }
    }
    finally { registry.close(); }
  } finally {store.close();}
}
