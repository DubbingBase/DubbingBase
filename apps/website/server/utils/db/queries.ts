import { cachePublicData } from "../cache/public-data";
import { useSupabaseAdmin } from "./client";
import { isKnownActor, isKnownMedia } from "./known-content-ids";
import {
  MEDIA_EMBED,
  MEDIA_FILTER_EMBED,
  isMediaKind,
  eqMediaRef,
  mediaRefFromEmbed,
  type MediaDetailVoiceActor,
  type MovieDetailResponse,
  type ToyDubbingProject,
} from "@app/shared-logic";

function omitMedia<T extends { media: unknown }>({ media: _media, ...rest }: T): Omit<T, "media"> {
  return rest;
}

/** Re-expose the provider reference of an embedded media as the legacy `content_id`/`content_type` pair. */
export function withContentRef<T extends { media: Parameters<typeof mediaRefFromEmbed>[0] }>(
  project: T,
) {
  const ref = mediaRefFromEmbed(project.media);
  return {
    ...omitMedia(project),
    content_id: ref?.contentId ?? null,
    content_type: ref?.contentType ?? null,
  };
}

export async function getWorkByActor(actorId: number) {
  if (!(await isKnownActor(actorId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase
    .from("work")
    .select(
      `*, display_character_name:character_name, voice_actors(*), dubbing_projects(*, ${MEDIA_EMBED})`,
    )
    .eq("actor_id", actorId);

  if (error) return [];
  return (data || []).map(({ display_character_name, ...row }) => ({
    ...row,
    character_name: display_character_name,
    dubbing_projects: row.dubbing_projects ? withContentRef(row.dubbing_projects) : null,
  }));
}

async function loadActorPageWorkByActor(actorId: number) {
  if (!(await isKnownActor(actorId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase
    .from("work")
    .select(
      `id,
      performance,
      reviewed_status,
      voice_actors(id, firstname, lastname, profile_picture),
      dubbing_projects(language, ${MEDIA_EMBED})`,
    )
    .eq("actor_id", actorId);

  if (error) throw error;
  return (data || []).map((row) => ({
    ...row,
    dubbing_projects: row.dubbing_projects ? withContentRef(row.dubbing_projects) : null,
  }));
}

export const getActorPageWorkByActor = cachePublicData(
  "actor-page-credits",
  loadActorPageWorkByActor,
  (rows) => rows.length > 0,
);

export async function getDubbingProjects(contentId: number, contentType: string) {
  const supabase = useSupabaseAdmin();
  if (!isMediaKind(contentType)) return [];
  const kind = contentType;
  if (!(await isKnownMedia(kind, contentId))) return [];
  const { data, error } = await eqMediaRef(
    supabase.from("dubbing_projects").select(`id,
       language,
       studio_data:companies(id, name, logo_url, roles),
       project_companies(role, company:companies(id, name, logo_url)),
       works:work(
         id,
         actor_id,
         voice_actor_id,
         game_character_id,
         movie_character_id,
         show_character_id,
         character_name,
         performance,
         note,
         reviewed_status,
         voice_actor:voice_actors(id, firstname, lastname, profile_picture, voice_actor_name)
       ),
       crew:dubbing_project_crew(
         id,
         person_id,
         job_id,
         job:jobs(id, name),
         person:voice_actors(id, firstname, lastname, profile_picture)
       ),
       ${MEDIA_FILTER_EMBED}`),
    kind,
    contentId,
  );

  if (error) return [];

  return (data || []).map((project) => ({
    ...omitMedia(project),
    content_id: contentId,
    content_type: kind,
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: (project.crew || []).map((member) => ({
      ...member,
      person: member.person ?? null,
    })),
  }));
}

const MEDIA_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    performance,
    note,
    reviewed_status,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture, voice_actor_name)
  )`;

// The dubbing crew shown next to the cast on the media pages (dubbing director, adaptation, mixing...).
const PAGE_CREW_SELECT = `crew:dubbing_project_crew(
    id,
    job:jobs(id, name),
    person:voice_actors(id, firstname, lastname, profile_picture, work(count))
  )`;

type CrewPerson = { work?: readonly { count: number }[] | null };

/**
 * Crew are not always voice actors: `has_credits` tells the page whether the person has voiced
 * anything, i.e. whether their voice-actor page has something to show.
 */
function pageCrewPerson<Person extends CrewPerson>(person: Person | null | undefined) {
  if (!person) return null;
  const { work, ...fields } = person;
  return { ...fields, has_credits: (work ?? []).some((credits) => credits.count > 0) };
}

function pageCrew<
  Member extends { id: number; job?: { name: string } | null; person?: CrewPerson | null },
>(crew: readonly Member[] | null | undefined) {
  return (crew ?? []).map((member) => ({
    id: member.id,
    job: member.job ?? null,
    person: pageCrewPerson(member.person),
  }));
}

const MEDIA_DETAIL_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    note,
    reviewed_status,
    movie_character:movie_characters(id, character_id, tvdb_character_id),
    show_character:show_characters(id, character_id, tvdb_character_id),
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  ),
  ${PAGE_CREW_SELECT}`;

export async function getDubbingProjectsForMediaEndpoint(
  contentId: number,
  contentType: string,
  projection: unknown,
) {
  if (projection === "media-summary") {
    return await getMediaPageDubbingProjectSummaries(contentId, contentType);
  }

  if (projection === "advertisement-page") {
    return await getAdvertisementPageDubbingProjects(contentId);
  }

  if (projection === "podcast-page") {
    return await getPodcastPageDubbingProjects(contentId);
  }

  return projection === "media-page"
    ? await getMediaPageDubbingProjects(contentId, contentType)
    : await getDubbingProjects(contentId, contentType);
}

const ADVERTISEMENT_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    performance,
    note,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  ),
  crew:dubbing_project_crew(
    id,
    person_id,
    job_id,
    job:jobs(id, name),
    person:voice_actors(id, firstname, lastname, profile_picture)
  )`;

async function loadAdvertisementPageDubbingProjects(contentId: number) {
  if (!(await isKnownMedia("advertisement", contentId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${ADVERTISEMENT_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    "advertisement",
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: (project.crew || []).map((member) => ({
      ...member,
      person: member.person ?? null,
    })),
  }));
}

export const getAdvertisementPageDubbingProjects = cachePublicData(
  "advertisement-page-credits",
  loadAdvertisementPageDubbingProjects,
  (rows) => rows.length > 0,
);

async function queryMediaPageDubbingProjectData(contentId: number, contentType: string) {
  const supabase = useSupabaseAdmin();
  if (!isMediaKind(contentType)) return { dubbingProjects: [], voiceActors: [] };
  const kind = contentType;
  if (!(await isKnownMedia(kind, contentId))) return { dubbingProjects: [], voiceActors: [] };
  const projectsQuery = eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${MEDIA_DETAIL_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    kind,
    contentId,
  );
  const [{ data, error }, tvdbCastRoles] = await Promise.all([
    projectsQuery,
    loadMediaPageTvdbCastRoles(kind, contentId),
  ]);

  if (error) throw error;

  const voiceActorsById = new Map<number, MediaDetailVoiceActor>();
  const dubbingProjects = (data || []).map((project) => ({
    id: project.id,
    language: project.language,
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: pageCrew(project.crew),
    works: (project.works || []).map((work) => {
      const voiceActorId = work.voice_actor?.id ?? null;
      if (voiceActorId !== null && !voiceActorsById.has(voiceActorId) && work.voice_actor) {
        const voiceActor = work.voice_actor;
        voiceActorsById.set(voiceActorId, {
          id: voiceActorId,
          firstname: work.voice_actor.firstname,
          lastname: work.voice_actor.lastname,
          profile_picture: voiceActor.profile_picture,
        });
      }

      return {
        id: work.id,
        actor_id: work.actor_id,
        character_name: work.character_name,
        note: work.note,
        reviewed_status: work.reviewed_status,
        voice_actor_id: voiceActorId,
        // A film or show credit's role, and the DubbingBase character that role belongs to (null when unlinked).
        movie_character_id: work.movie_character?.id ?? null,
        show_character_id: work.show_character?.id ?? null,
        character_id:
          work.movie_character?.character_id ?? work.show_character?.character_id ?? null,
        tvdb_character_id:
          work.movie_character?.tvdb_character_id ?? work.show_character?.tvdb_character_id ?? null,
      };
    }),
  }));

  return { dubbingProjects, voiceActors: [...voiceActorsById.values()], tvdbCastRoles };
}

export const getMediaPageDubbingProjectData = cachePublicData(
  "media-page-credits",
  queryMediaPageDubbingProjectData,
  (result) => result.dubbingProjects.length > 0,
);

async function loadMediaPageTvdbCastRoles(
  kind: string,
  contentId: number,
): Promise<NonNullable<MovieDetailResponse["tvdbCastRoles"]>> {
  const supabase = useSupabaseAdmin();
  if (kind === "movie") {
    const { data, error } = await eqMediaRef(
      supabase
        .from("movie_characters")
        .select(`id, tmdb_cast_id, tvdb_character_id, ${MEDIA_FILTER_EMBED}`)
        .not("tvdb_character_id", "is", null),
      kind,
      contentId,
    );
    if (error) throw error;
    return Object.fromEntries(
      (data ?? []).flatMap(({ id, tmdb_cast_id, tvdb_character_id }) =>
        tmdb_cast_id != null && tvdb_character_id != null
          ? [[tmdb_cast_id, { roleId: id, tvdbCharacterId: tvdb_character_id }]]
          : [],
      ),
    );
  }
  if (kind === "tv") {
    const { data, error } = await eqMediaRef(
      supabase
        .from("show_characters")
        .select(`id, tmdb_credit_id, tvdb_character_id, ${MEDIA_FILTER_EMBED}`)
        .not("tvdb_character_id", "is", null),
      kind,
      contentId,
    );
    if (error) throw error;
    return Object.fromEntries(
      (data ?? []).flatMap(({ id, tmdb_credit_id, tvdb_character_id }) =>
        tmdb_credit_id != null && tvdb_character_id != null
          ? [[tmdb_credit_id, { roleId: id, tvdbCharacterId: tvdb_character_id }]]
          : [],
      ),
    );
  }
  return {};
}

async function loadMediaPageDubbingProjects(
  contentId: number,
  contentType: string,
  projectId?: number,
) {
  const supabase = useSupabaseAdmin();
  if (!isMediaKind(contentType)) return [];
  const kind = contentType;
  if (!(await isKnownMedia(kind, contentId))) return [];
  let query = eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${MEDIA_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    kind,
    contentId,
  );

  if (projectId !== undefined) query = query.eq("id", projectId);

  const { data, error } = await query;

  if (error) throw error;

  return (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: [],
  }));
}

export const getMediaPageDubbingProjects = cachePublicData(
  "media-page-project",
  loadMediaPageDubbingProjects,
  (rows) => rows.length > 0,
);

async function loadMediaPageDubbingProjectSummaries(contentId: number, contentType: string) {
  const supabase = useSupabaseAdmin();
  if (!isMediaKind(contentType)) return [];
  const kind = contentType;
  if (!(await isKnownMedia(kind, contentId))) return [];
  const { data, error } = await eqMediaRef(
    supabase.from("dubbing_projects").select(`id,
      language,
      studio_data:companies(id, name, logo_url, roles),
      project_companies(role, company:companies(id, name, logo_url)),
      works:work(actor_id),
      crew:dubbing_project_crew(
        id,
        job:jobs(id, name),
        person:voice_actors(id, firstname, lastname)
      ),
       ${MEDIA_FILTER_EMBED}`),
    kind,
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => {
    const voiceActorIds = new Set(
      (project.works || []).flatMap((work) =>
        typeof work.actor_id === "number" ? [work.actor_id] : [],
      ),
    );
    return {
      id: project.id,
      language: project.language,
      studio_data: project.studio_data ?? null,
      project_companies: project.project_companies,
      has_voice_actor: voiceActorIds.size > 0,
      voice_actor_count: voiceActorIds.size,
      work_count: project.works?.length || 0,
      crew: (project.crew || []).map((member) => ({
        ...member,
        person: member.person ?? null,
      })),
    };
  });
}

export const getMediaPageDubbingProjectSummaries = cachePublicData(
  "media-page-credit-summaries",
  loadMediaPageDubbingProjectSummaries,
  (rows) => rows.length > 0,
);

const PODCAST_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    performance,
    note,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  ),
  crew:dubbing_project_crew(
    id,
    job:jobs(id, name),
    person:voice_actors(id, firstname, lastname)
  )`;

async function loadPodcastPageDubbingProjects(contentId: number) {
  if (!(await isKnownMedia("podcast", contentId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${PODCAST_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    "podcast",
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: (project.crew || []).map((member) => ({
      ...member,
      person: member.person ?? null,
    })),
  }));
}

export const getPodcastPageDubbingProjects = cachePublicData(
  "podcast-page-credits",
  loadPodcastPageDubbingProjects,
  (rows) => rows.length > 0,
);

const TOY_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    performance,
    note,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  ),
  crew:dubbing_project_crew(
    id,
    job:jobs(id, name),
    person:voice_actors(id, firstname, lastname)
  )`;

async function loadToyPageDubbingProjects(contentId: number): Promise<ToyDubbingProject[]> {
  if (!(await isKnownMedia("toy", contentId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${TOY_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    "toy",
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data || null,
    project_companies: project.project_companies,
    crew: (project.crew || []).map((member) => ({
      ...member,
      person: member.person ?? null,
    })),
  }));
}

export const getToyPageDubbingProjects = cachePublicData(
  "toy-page-credits",
  loadToyPageDubbingProjects,
  (rows) => rows.length > 0,
);

const GAME_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    game_character_id,
    character_name,
    performance,
    note,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  ),
  ${PAGE_CREW_SELECT}`;

async function loadGamePageDubbingProjects(contentId: number) {
  if (!(await isKnownMedia("video_game", contentId))) return [];
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${GAME_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    "video_game",
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => ({
      ...work,
      voice_actor: work.voice_actor ?? null,
    })),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
    crew: pageCrew(project.crew),
  }));
}

export const getGamePageDubbingProjects = cachePublicData(
  "game-page-credits",
  loadGamePageDubbingProjects,
  (rows) => rows.length > 0,
);

const EPISODE_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(
    id,
    actor_id,
    character_name,
    note,
    reviewed_status,
    voice_actor:voice_actors(id, firstname, lastname, profile_picture)
  )`;

async function loadEpisodePageDubbingProjectData(
  contentId: number,
  preferredProjectId?: number,
  locale?: string,
) {
  if (!(await isKnownMedia("tv", contentId))) {
    return { dubbingProjects: [], activeProjectId: null, activeProjectWorks: [], voiceActors: [] };
  }
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${EPISODE_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    "tv",
    contentId,
  );

  if (error) throw new Error("Failed to load episode dubbing projects");

  const voiceActorsById = new Map<
    number,
    {
      id: number;
      firstname?: string | null;
      lastname?: string | null;
      profile_picture?: string | null;
    }
  >();
  const projectsWithWorks = (data || []).map((project) => ({
    ...omitMedia(project),
    works: (project.works || []).map((work) => {
      const voiceActorId = work.voice_actor?.id ?? null;
      if (voiceActorId !== null && !voiceActorsById.has(voiceActorId) && work.voice_actor) {
        const voiceActor = work.voice_actor;
        voiceActorsById.set(voiceActor.id, {
          id: voiceActor.id,
          firstname: voiceActor.firstname,
          lastname: voiceActor.lastname,
          profile_picture: voiceActor.profile_picture,
        });
      }

      return {
        id: work.id,
        actor_id: work.actor_id,
        character_name: work.character_name,
        note: work.note,
        reviewed_status: work.reviewed_status,
        voice_actor_id: voiceActorId,
      };
    }),
    studio_data: project.studio_data ?? null,
    project_companies: project.project_companies,
  }));

  const visibleProjects = projectsWithWorks
    .map((project) => ({
      id: project.id,
      language: project.language,
      studio_data: project.studio_data,
      project_companies: project.project_companies,
      workCount: project.works.length,
      voiceActorCount: new Set(
        project.works.map((work) => work.voice_actor_id).filter((id): id is number => id !== null),
      ).size,
      works: project.works,
    }))
    .filter((project) => project.voiceActorCount > 0)
    .sort((a, b) => {
      const aPreferred = a.language?.toLowerCase().startsWith(locale?.toLowerCase() ?? "") ? 1 : 0;
      const bPreferred = b.language?.toLowerCase().startsWith(locale?.toLowerCase() ?? "") ? 1 : 0;
      return bPreferred - aPreferred || b.workCount - a.workCount;
    });
  const activeProject =
    visibleProjects.find((project) => project.id === preferredProjectId) || visibleProjects[0];

  return {
    dubbingProjects: visibleProjects.map(({ works: _works, ...project }) => project),
    activeProjectId: activeProject?.id ?? null,
    activeProjectWorks: activeProject?.works ?? [],
    voiceActors: activeProject
      ? [
          ...new Set(
            activeProject.works.map((work) => work.voice_actor_id).filter((id) => id !== null),
          ),
        ]
          .map((id) => voiceActorsById.get(id))
          .filter((actor) => actor !== undefined)
      : [],
  };
}

export const getEpisodePageDubbingProjectData = cachePublicData(
  "episode-page-credits",
  loadEpisodePageDubbingProjectData,
  (projection) => projection.dubbingProjects.length > 0,
);

async function loadEpisodePageProjectWorks(contentId: number, projectId: number) {
  if (!(await isKnownMedia("tv", contentId))) return { projectId, works: [], voiceActors: [] };
  const supabase = useSupabaseAdmin();
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(
        `id, works:work(id, actor_id, character_name, note, voice_actor:voice_actors(id, firstname, lastname, profile_picture)), ${MEDIA_FILTER_EMBED}`,
      )
      .eq("id", projectId),
    "tv",
    contentId,
  ).maybeSingle();

  if (error) throw new Error("Failed to load episode project works");
  if (!data) return { projectId, works: [], voiceActors: [] };

  const voiceActorsById = new Map<
    number,
    {
      id: number;
      firstname?: string | null;
      lastname?: string | null;
      profile_picture?: string | null;
    }
  >();
  const works = (data.works || []).map((work) => {
    const voiceActorId = work.voice_actor?.id ?? null;
    if (voiceActorId !== null && work.voice_actor && !voiceActorsById.has(voiceActorId)) {
      const voiceActor = work.voice_actor;
      voiceActorsById.set(voiceActorId, {
        id: voiceActor.id,
        firstname: voiceActor.firstname,
        lastname: voiceActor.lastname,
        profile_picture: voiceActor.profile_picture,
      });
    }
    return {
      id: work.id,
      actor_id: work.actor_id,
      character_name: work.character_name,
      note: work.note,
      voice_actor_id: voiceActorId,
    };
  });

  return { projectId, works, voiceActors: [...voiceActorsById.values()] };
}

export const getEpisodePageProjectWorks = cachePublicData(
  "episode-page-project-works",
  loadEpisodePageProjectWorks,
  (projection) => projection.works.length > 0,
);

const SEASON_PAGE_DUBBING_PROJECTS_SELECT = `id,
  language,
  studio_data:companies(id, name, logo_url, roles),
  project_companies(role, company:companies(id, name, logo_url)),
  works:work(voice_actor:voice_actors(id))`;

async function loadSeasonPageDubbingProjects(contentId: number, contentType: string) {
  const supabase = useSupabaseAdmin();
  if (!isMediaKind(contentType)) return [];
  const kind = contentType;
  if (!(await isKnownMedia(kind, contentId))) return [];
  const { data, error } = await eqMediaRef(
    supabase
      .from("dubbing_projects")
      .select(`${SEASON_PAGE_DUBBING_PROJECTS_SELECT}, ${MEDIA_FILTER_EMBED}`),
    kind,
    contentId,
  );

  if (error) throw error;

  return (data || []).map((project) => {
    const works = project.works || [];
    const voiceActorIds = new Set<number>();
    let hasVoiceActor = false;

    for (const work of works) {
      if (work.voice_actor) {
        hasVoiceActor = true;
        if (work.voice_actor.id) voiceActorIds.add(work.voice_actor.id);
      }
    }

    return {
      id: project.id,
      language: project.language,
      studio_data: project.studio_data ?? null,
      project_companies: project.project_companies,
      has_voice_actor: hasVoiceActor,
      voice_actor_count: voiceActorIds.size,
      work_count: works.length,
    };
  });
}

export const getSeasonPageDubbingProjects = cachePublicData(
  "season-page-credits",
  loadSeasonPageDubbingProjects,
  (rows) => rows.length > 0,
);

export async function getWorkVotes(
  workIds: number[],
  userId?: string,
): Promise<Record<number, { up_count: number; down_count: number; user_vote: string | null }>> {
  if (workIds.length === 0) return {};

  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase.rpc("get_work_votes_with_user", {
    p_work_ids: workIds,
    p_user_id: userId || undefined,
  });

  if (error) return {};

  // Initialize with zero counts (matches old DatabaseClient behavior)
  const voteMap: Record<
    number,
    { up_count: number; down_count: number; user_vote: string | null }
  > = {};
  for (const workId of workIds) {
    voteMap[workId] = { up_count: 0, down_count: 0, user_vote: null };
  }

  // Overwrite with actual data
  for (const row of data || []) {
    voteMap[row.work_id] = {
      up_count: row.up_count,
      down_count: row.down_count,
      user_vote: row.user_vote,
    };
  }
  return voteMap;
}

export async function getTopContributors(limit = 10) {
  const supabase = useSupabaseAdmin();
  const { data, error } = await supabase.rpc("get_top_contributors", {
    limit_param: limit,
  });
  if (error) return [];
  return data || [];
}
