/**
 * The `jobs` table stores one name per job (French catalog names). This maps each known name to
 * its i18n key so the label follows the visitor's locale; a job an admin adds later has no
 * entry yet and is shown as stored.
 */
const CREW_JOB_KEYS: Readonly<Record<string, string>> = {
  "Direction Artistique": "crewJobs.artisticDirection",
  Adaptation: "crewJobs.adaptation",
  Enregistrement: "crewJobs.recording",
  Montage: "crewJobs.editing",
  Mixage: "crewJobs.mixing",
  "Chargé de projet": "crewJobs.projectManager",
  "Creative Supervision": "crewJobs.creativeSupervision",
  "Gestion de projet": "crewJobs.projectManagement",
  "Chargé de production": "crewJobs.productionManager",
  Traduction: "crewJobs.translation",
  Détection: "crewJobs.detection",
  Calligraphie: "crewJobs.calligraphy",
};

export function useCrewJobLabel() {
  const { t } = useI18n();

  return (name: string): string => {
    const key = CREW_JOB_KEYS[name.trim()];
    return key ? t(key) : name;
  };
}
