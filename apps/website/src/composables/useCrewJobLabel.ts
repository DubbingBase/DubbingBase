/**
 * The `jobs` table stores one French name per job. Crew jobs are identified by their catalog id
 * (as in the API and the editors), so each known id maps to an i18n key and the label follows
 * the visitor's locale. A job without an entry yet is shown under its stored name.
 */
const CREW_JOB_KEYS: Readonly<Record<number, string>> = {
  1: "crewJobs.artisticDirection",
  2: "crewJobs.adaptation",
  3: "crewJobs.recording",
  4: "crewJobs.editing",
  5: "crewJobs.mixing",
  6: "crewJobs.projectManager",
  7: "crewJobs.creativeSupervision",
  // "Gestion de projet": renamed to "Chargé de projet" by the catalog migration when that job was missing.
  8: "crewJobs.projectManager",
  9: "crewJobs.productionManager",
  10: "crewJobs.translation",
  11: "crewJobs.detection",
  12: "crewJobs.calligraphy",
  13: "crewJobs.subtitles",
};

export function useCrewJobLabel() {
  const { t } = useI18n();

  return (job: { id: number; name: string }): string => {
    const key = CREW_JOB_KEYS[job.id];
    return key ? t(key) : job.name;
  };
}
