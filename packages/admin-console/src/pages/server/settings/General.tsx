// Server › Settings › General: the Apply card while settings wait, System name, Time zone, Banner and Play counts.
import { SystemName, Banner } from "./Banner";
import { SettingsTop } from "./PendingBar";
import { TimeZone } from "./TimeZone";
import { PlayCounts } from "./PlayCounts";

export default function General() {
  return (
    <>
      <SettingsTop />
      <SystemName />
      <TimeZone />
      <Banner />
      <PlayCounts />
    </>
  );
}
