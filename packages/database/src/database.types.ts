export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      api_tokens: {
        Row: {
          created_at: string;
          expires_at: string | null;
          id: string;
          last_used_at: string | null;
          name: string;
          prefix: string;
          revoked_at: string | null;
          scopes: string[];
          token_hash: string;
          trusted_issued: boolean;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          last_used_at?: string | null;
          name: string;
          prefix: string;
          revoked_at?: string | null;
          scopes: string[];
          token_hash: string;
          trusted_issued?: boolean;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          last_used_at?: string | null;
          name?: string;
          prefix?: string;
          revoked_at?: string | null;
          scopes?: string[];
          token_hash?: string;
          trusted_issued?: boolean;
          user_id?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          action: string;
          changed_fields: string[];
          created_at: string | null;
          entity_id: string;
          entity_type: string;
          id: string;
          metadata: NonNullable<Json>;
          new_value: Json | null;
          points_awarded: number | null;
          previous_value: Json | null;
          request_fingerprint: string | null;
          request_id: string | null;
          reverted_at: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          changed_fields?: string[];
          created_at?: string | null;
          entity_id: string;
          entity_type: string;
          id?: string;
          metadata?: NonNullable<Json>;
          new_value?: Json | null;
          points_awarded?: number | null;
          previous_value?: Json | null;
          request_fingerprint?: string | null;
          request_id?: string | null;
          reverted_at?: string | null;
          user_id: string;
        };
        Update: {
          action?: string;
          changed_fields?: string[];
          created_at?: string | null;
          entity_id?: string;
          entity_type?: string;
          id?: string;
          metadata?: NonNullable<Json>;
          new_value?: Json | null;
          points_awarded?: number | null;
          previous_value?: Json | null;
          request_fingerprint?: string | null;
          request_id?: string | null;
          reverted_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      characters: {
        Row: {
          created_at: string;
          created_by: string;
          id: string;
          localized_names: NonNullable<Json>;
          name: string;
          updated_at: string;
          updated_by: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          id?: string;
          localized_names?: NonNullable<Json>;
          name: string;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: string;
          localized_names?: NonNullable<Json>;
          name?: string;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [];
      };
      companies: {
        Row: {
          city: string | null;
          country: string | null;
          created_at: string | null;
          description: string | null;
          id: number;
          logo_url: string | null;
          name: string;
          roles: string[];
          social_media_links: Json | null;
          updated_at: string;
          website_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          city?: string | null;
          country?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: number;
          logo_url?: string | null;
          name: string;
          roles?: string[];
          social_media_links?: Json | null;
          updated_at?: string;
          website_url?: string | null;
        };
        Update: {
          city?: string | null;
          country?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: number;
          logo_url?: string | null;
          name?: string;
          roles?: string[];
          social_media_links?: Json | null;
          updated_at?: string;
          website_url?: string | null;
        };
        Relationships: [];
      };
      contribution_decisions: {
        Row: {
          applied: boolean;
          category: string;
          decided_at: string;
          entity_id: string;
          note: string | null;
          outcome: string;
        };
        ComputedFields: never;
        Insert: {
          applied?: boolean;
          category: string;
          decided_at?: string;
          entity_id: string;
          note?: string | null;
          outcome: string;
        };
        Update: {
          applied?: boolean;
          category?: string;
          decided_at?: string;
          entity_id?: string;
          note?: string | null;
          outcome?: string;
        };
        Relationships: [];
      };
      contribution_external_id_proposals: {
        Row: {
          created_at: string;
          field: string;
          found_name: string | null;
          id: number;
          proposed_by: string;
          value: string;
          voice_actor_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          field: string;
          found_name?: string | null;
          id?: never;
          proposed_by: string;
          value: string;
          voice_actor_id: number;
        };
        Update: {
          created_at?: string;
          field?: string;
          found_name?: string | null;
          id?: never;
          proposed_by?: string;
          value?: string;
          voice_actor_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "contribution_external_id_proposals_voice_actor_id_fkey";
            columns: ["voice_actor_id"];
            isOneToOne: false;
            referencedRelation: "voice_actors";
            referencedColumns: ["id"];
          },
        ];
      };
      contribution_votes: {
        Row: {
          answer: string;
          category: string;
          created_at: string;
          entity_id: string;
          user_id: string;
          weight: number;
        };
        ComputedFields: never;
        Insert: {
          answer: string;
          category: string;
          created_at?: string;
          entity_id: string;
          user_id: string;
          weight: number;
        };
        Update: {
          answer?: string;
          category?: string;
          created_at?: string;
          entity_id?: string;
          user_id?: string;
          weight?: number;
        };
        Relationships: [];
      };
      dubbing_language_reviews: {
        Row: {
          applied_at: string;
          decision: NonNullable<Json>;
          id: number;
          source_snapshot: NonNullable<Json>;
          target_snapshot: Json | null;
        };
        ComputedFields: never;
        Insert: {
          applied_at?: string;
          decision: NonNullable<Json>;
          id?: never;
          source_snapshot: NonNullable<Json>;
          target_snapshot?: Json | null;
        };
        Update: {
          applied_at?: string;
          decision?: NonNullable<Json>;
          id?: never;
          source_snapshot?: NonNullable<Json>;
          target_snapshot?: Json | null;
        };
        Relationships: [];
      };
      dubbing_project_crew: {
        Row: {
          created_at: string | null;
          dubbing_project_id: number;
          id: number;
          job_id: number;
          person_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          dubbing_project_id: number;
          id?: number;
          job_id: number;
          person_id: number;
        };
        Update: {
          created_at?: string | null;
          dubbing_project_id?: number;
          id?: number;
          job_id?: number;
          person_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "dubbing_project_crew_dubbing_project_id_fkey";
            columns: ["dubbing_project_id"];
            isOneToOne: false;
            referencedRelation: "dubbing_projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "dubbing_project_crew_job_id_fkey";
            columns: ["job_id"];
            isOneToOne: false;
            referencedRelation: "jobs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "dubbing_project_crew_person_id_fkey";
            columns: ["person_id"];
            isOneToOne: false;
            referencedRelation: "voice_actors";
            referencedColumns: ["id"];
          },
        ];
      };
      dubbing_projects: {
        Row: {
          created_at: string | null;
          id: number;
          language: string;
          media_id: number;
          status: string | null;
          studio_id: number | null;
          updated_at: string | null;
          dubbing_project_completeness: number | null;
        };
        ComputedFields: "dubbing_project_completeness";
        Insert: {
          created_at?: string | null;
          id?: number;
          language: string;
          media_id: number;
          status?: string | null;
          studio_id?: number | null;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: number;
          language?: string;
          media_id?: number;
          status?: string | null;
          studio_id?: number | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "dubbing_projects_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "dubbing_projects_studio_id_fkey";
            columns: ["studio_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "dubbing_projects_studio_id_fkey";
            columns: ["studio_id"];
            isOneToOne: false;
            referencedRelation: "studios";
            referencedColumns: ["id"];
          },
        ];
      };
      game_cast_order_entries: {
        Row: {
          game_character_id: string;
          media_id: number;
          position: number;
        };
        ComputedFields: never;
        Insert: {
          game_character_id: string;
          media_id: number;
          position: number;
        };
        Update: {
          game_character_id?: string;
          media_id?: number;
          position?: number;
        };
        Relationships: [
          {
            foreignKeyName: "game_cast_order_entries_character_fkey";
            columns: ["game_character_id", "media_id"];
            isOneToOne: true;
            referencedRelation: "game_characters";
            referencedColumns: ["id", "media_id"];
          },
          {
            foreignKeyName: "game_cast_order_entries_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "game_cast_orders";
            referencedColumns: ["media_id"];
          },
        ];
      };
      game_cast_orders: {
        Row: {
          media_id: number;
          updated_at: string;
          updated_by: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          media_id: number;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Update: {
          media_id?: number;
          updated_at?: string;
          updated_by?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "game_cast_orders_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: true;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      game_characters: {
        Row: {
          character_id: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          igdb_character_id: number | null;
          media_id: number;
          name: string;
          updated_at: string;
          updated_by: string | null;
          wikidata_qid: string | null;
        };
        ComputedFields: never;
        Insert: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          igdb_character_id?: number | null;
          media_id: number;
          name: string;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Update: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          igdb_character_id?: number | null;
          media_id?: number;
          name?: string;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "game_characters_character_id_fkey";
            columns: ["character_id"];
            isOneToOne: false;
            referencedRelation: "characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "game_characters_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      gamification_task_locks: {
        Row: {
          category: string;
          claim_id: string;
          consumed_at: string | null;
          entity_id: string;
          expires_at: string;
          locked_at: string | null;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          category: string;
          claim_id?: string;
          consumed_at?: string | null;
          entity_id: string;
          expires_at?: string;
          locked_at?: string | null;
          user_id?: string | null;
        };
        Update: {
          category?: string;
          claim_id?: string;
          consumed_at?: string | null;
          entity_id?: string;
          expires_at?: string;
          locked_at?: string | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      gamification_task_submission_results: {
        Row: {
          claim_id: string;
          created_at: string;
          points_awarded: number;
          submission_fingerprint: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          claim_id: string;
          created_at?: string;
          points_awarded: number;
          submission_fingerprint: string;
          user_id: string;
        };
        Update: {
          claim_id?: string;
          created_at?: string;
          points_awarded?: number;
          submission_fingerprint?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      images: {
        Row: {
          author: string;
          bucket: string;
          created_at: string;
          license: string;
          path: string;
          source_url: string | null;
          uploaded_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          author: string;
          bucket: string;
          created_at?: string;
          license: string;
          path: string;
          source_url?: string | null;
          uploaded_by?: string | null;
        };
        Update: {
          author?: string;
          bucket?: string;
          created_at?: string;
          license?: string;
          path?: string;
          source_url?: string | null;
          uploaded_by?: string | null;
        };
        Relationships: [];
      };
      jobs: {
        Row: {
          created_at: string | null;
          id: number;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          id?: number;
          name: string;
        };
        Update: {
          created_at?: string | null;
          id?: number;
          name?: string;
        };
        Relationships: [];
      };
      legacy_wiki_check_reprocesses: {
        Row: {
          archived_msg_id: number;
          outcome: string;
          processed_at: string;
          queued_msg_id: number;
          tmdb_id: number;
        };
        ComputedFields: never;
        Insert: {
          archived_msg_id: number;
          outcome: string;
          processed_at?: string;
          queued_msg_id: number;
          tmdb_id: number;
        };
        Update: {
          archived_msg_id?: number;
          outcome?: string;
          processed_at?: string;
          queued_msg_id?: number;
          tmdb_id?: number;
        };
        Relationships: [];
      };
      media: {
        Row: {
          content_id: number;
          created_at: string;
          id: number;
          kind: string;
          wikidata_qid: string | null;
        };
        ComputedFields: never;
        Insert: {
          content_id: number;
          created_at?: string;
          id?: never;
          kind: string;
          wikidata_qid?: string | null;
        };
        Update: {
          content_id?: number;
          created_at?: string;
          id?: never;
          kind?: string;
          wikidata_qid?: string | null;
        };
        Relationships: [];
      };
      media_role_labels: {
        Row: {
          id: number;
          media_id: number | null;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          id?: never;
          media_id?: number | null;
          name: string;
        };
        Update: {
          id?: never;
          media_id?: number | null;
          name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "media_role_labels_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      movie_characters: {
        Row: {
          character_id: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          media_id: number;
          name: string;
          tmdb_cast_id: number | null;
          tvdb_character_id: number | null;
          updated_at: string;
          updated_by: string | null;
          wikidata_qid: string | null;
        };
        ComputedFields: never;
        Insert: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          media_id: number;
          name: string;
          tmdb_cast_id?: number | null;
          tvdb_character_id?: number | null;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Update: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          media_id?: number;
          name?: string;
          tmdb_cast_id?: number | null;
          tvdb_character_id?: number | null;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "movie_characters_character_id_fkey";
            columns: ["character_id"];
            isOneToOne: false;
            referencedRelation: "characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "movie_characters_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      project_attachments: {
        Row: {
          created_at: string | null;
          created_by: string | null;
          description: string | null;
          dubbing_project_id: number;
          file_name: string;
          file_path: string;
          id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          created_by?: string | null;
          description?: string | null;
          dubbing_project_id: number;
          file_name: string;
          file_path: string;
          id?: number;
        };
        Update: {
          created_at?: string | null;
          created_by?: string | null;
          description?: string | null;
          dubbing_project_id?: number;
          file_name?: string;
          file_path?: string;
          id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "project_attachments_dubbing_project_id_fkey";
            columns: ["dubbing_project_id"];
            isOneToOne: false;
            referencedRelation: "dubbing_projects";
            referencedColumns: ["id"];
          },
        ];
      };
      project_companies: {
        Row: {
          company_id: number;
          created_at: string;
          id: number;
          project_id: number;
          role: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: number;
          created_at?: string;
          id?: never;
          project_id: number;
          role: string;
        };
        Update: {
          company_id?: number;
          created_at?: string;
          id?: never;
          project_id?: number;
          role?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_companies_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_companies_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "studios";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_companies_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "dubbing_projects";
            referencedColumns: ["id"];
          },
        ];
      };
      show_characters: {
        Row: {
          character_id: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          media_id: number;
          name: string;
          tmdb_credit_id: string | null;
          tvdb_character_id: number | null;
          updated_at: string;
          updated_by: string | null;
          wikidata_qid: string | null;
        };
        ComputedFields: never;
        Insert: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          media_id: number;
          name: string;
          tmdb_credit_id?: string | null;
          tvdb_character_id?: number | null;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Update: {
          character_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          media_id?: number;
          name?: string;
          tmdb_credit_id?: string | null;
          tvdb_character_id?: number | null;
          updated_at?: string;
          updated_by?: string | null;
          wikidata_qid?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "show_characters_character_id_fkey";
            columns: ["character_id"];
            isOneToOne: false;
            referencedRelation: "characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "show_characters_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: false;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      toy_metadata: {
        Row: {
          cover_url: string | null;
          created_at: string;
          created_by: string | null;
          description: string | null;
          manufacturer: string | null;
          media_id: number;
          name: string;
          product_line: string | null;
          release_year: number | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          cover_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          manufacturer?: string | null;
          media_id: number;
          name: string;
          product_line?: string | null;
          release_year?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          cover_url?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          manufacturer?: string | null;
          media_id?: number;
          name?: string;
          product_line?: string | null;
          release_year?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "toy_metadata_media_id_fkey";
            columns: ["media_id"];
            isOneToOne: true;
            referencedRelation: "media";
            referencedColumns: ["id"];
          },
        ];
      };
      user_profiles: {
        Row: {
          bio: string | null;
          created_at: string | null;
          created_by: string | null;
          date_of_birth: string | null;
          id: string;
          nationality: string | null;
          social_media_links: Json | null;
          updated_at: string | null;
          updated_by: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          bio?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          date_of_birth?: string | null;
          id?: string;
          nationality?: string | null;
          social_media_links?: Json | null;
          updated_at?: string | null;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          bio?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          date_of_birth?: string | null;
          id?: string;
          nationality?: string | null;
          social_media_links?: Json | null;
          updated_at?: string | null;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      user_reports: {
        Row: {
          created_at: string;
          details: string | null;
          id: string;
          reason: string;
          reporter_id: string;
          status: Database["public"]["Enums"]["user_report_status"];
          target_url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          details?: string | null;
          id?: string;
          reason: string;
          reporter_id: string;
          status?: Database["public"]["Enums"]["user_report_status"];
          target_url: string;
        };
        Update: {
          created_at?: string;
          details?: string | null;
          id?: string;
          reason?: string;
          reporter_id?: string;
          status?: Database["public"]["Enums"]["user_report_status"];
          target_url?: string;
        };
        Relationships: [];
      };
      user_voice_actor_link_requests: {
        Row: {
          actor_id: string;
          audit_log_id: string | null;
          completed_at: string | null;
          created_at: string;
          expected_link_id: string | null;
          operation: string;
          payload_fingerprint: string;
          request_id: string;
          result_changed: boolean | null;
          result_link_id: string | null;
          target_user_id: string;
          voice_actor_id: number;
        };
        ComputedFields: never;
        Insert: {
          actor_id: string;
          audit_log_id?: string | null;
          completed_at?: string | null;
          created_at?: string;
          expected_link_id?: string | null;
          operation: string;
          payload_fingerprint: string;
          request_id: string;
          result_changed?: boolean | null;
          result_link_id?: string | null;
          target_user_id: string;
          voice_actor_id: number;
        };
        Update: {
          actor_id?: string;
          audit_log_id?: string | null;
          completed_at?: string | null;
          created_at?: string;
          expected_link_id?: string | null;
          operation?: string;
          payload_fingerprint?: string;
          request_id?: string;
          result_changed?: boolean | null;
          result_link_id?: string | null;
          target_user_id?: string;
          voice_actor_id?: number;
        };
        Relationships: [];
      };
      user_voice_actor_links: {
        Row: {
          created_at: string | null;
          created_by: string | null;
          id: string;
          updated_at: string | null;
          updated_by: string | null;
          user_id: string;
          voice_actor_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          updated_at?: string | null;
          updated_by?: string | null;
          user_id: string;
          voice_actor_id: number;
        };
        Update: {
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          updated_at?: string | null;
          updated_by?: string | null;
          user_id?: string;
          voice_actor_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "user_voice_actor_links_voice_actor_id_fkey";
            columns: ["voice_actor_id"];
            isOneToOne: false;
            referencedRelation: "voice_actors";
            referencedColumns: ["id"];
          },
        ];
      };
      voice_actor_subscriptions: {
        Row: {
          created_at: string;
          user_id: string;
          voice_actor_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          user_id: string;
          voice_actor_id: number;
        };
        Update: {
          created_at?: string;
          user_id?: string;
          voice_actor_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "voice_actor_subscriptions_voice_actor_id_fkey";
            columns: ["voice_actor_id"];
            isOneToOne: false;
            referencedRelation: "voice_actors";
            referencedColumns: ["id"];
          },
        ];
      };
      voice_actors: {
        Row: {
          awards: string | null;
          bio: string | null;
          created_at: string | null;
          created_by: string | null;
          date_of_birth: string | null;
          duplicate_first_name_tokens: string[] | null;
          duplicate_last_name_tokens: string[] | null;
          firstname: string;
          id: number;
          lastname: string;
          nationality: string | null;
          profile_picture: string | null;
          social_media_links: Json | null;
          status: Database["public"]["Enums"]["voice_actor_status"] | null;
          tmdb_id: number | null;
          updated_at: string | null;
          updated_by: string | null;
          wikidata_id: string | null;
          years_active: string | null;
          voice_actor_completeness: number | null;
          voice_actor_name: string | null;
        };
        ComputedFields: "voice_actor_completeness" | "voice_actor_name";
        Insert: {
          awards?: string | null;
          bio?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          date_of_birth?: string | null;
          duplicate_first_name_tokens?: never;
          duplicate_last_name_tokens?: never;
          firstname: string;
          id?: number;
          lastname: string;
          nationality?: string | null;
          profile_picture?: string | null;
          social_media_links?: Json | null;
          status?: Database["public"]["Enums"]["voice_actor_status"] | null;
          tmdb_id?: number | null;
          updated_at?: string | null;
          updated_by?: string | null;
          wikidata_id?: string | null;
          years_active?: string | null;
        };
        Update: {
          awards?: string | null;
          bio?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          date_of_birth?: string | null;
          duplicate_first_name_tokens?: never;
          duplicate_last_name_tokens?: never;
          firstname?: string;
          id?: number;
          lastname?: string;
          nationality?: string | null;
          profile_picture?: string | null;
          social_media_links?: Json | null;
          status?: Database["public"]["Enums"]["voice_actor_status"] | null;
          tmdb_id?: number | null;
          updated_at?: string | null;
          updated_by?: string | null;
          wikidata_id?: string | null;
          years_active?: string | null;
        };
        Relationships: [];
      };
      votes: {
        Row: {
          created_at: string | null;
          id: number;
          user_id: string;
          vote_type: string;
          work_id: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          id?: never;
          user_id: string;
          vote_type: string;
          work_id: number;
        };
        Update: {
          created_at?: string | null;
          id?: never;
          user_id?: string;
          vote_type?: string;
          work_id?: number;
        };
        Relationships: [
          {
            foreignKeyName: "votes_work_id_fkey";
            columns: ["work_id"];
            isOneToOne: false;
            referencedRelation: "work";
            referencedColumns: ["id"];
          },
        ];
      };
      wikipedia_credit_review: {
        Row: {
          content_id: number;
          content_type: string;
          created_at: string;
          evidence: NonNullable<Json>;
          evidence_hash: string | null;
          id: number;
          language: string;
          page_id: number;
          provisional_role_id: string | null;
          reason: string;
          resolution: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          revision_id: number;
          wikipedia_language: string;
          work_id: number | null;
        };
        ComputedFields: never;
        Insert: {
          content_id: number;
          content_type: string;
          created_at?: string;
          evidence: NonNullable<Json>;
          evidence_hash?: never;
          id?: never;
          language: string;
          page_id: number;
          provisional_role_id?: string | null;
          reason: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          revision_id: number;
          wikipedia_language: string;
          work_id?: number | null;
        };
        Update: {
          content_id?: number;
          content_type?: string;
          created_at?: string;
          evidence?: NonNullable<Json>;
          evidence_hash?: never;
          id?: never;
          language?: string;
          page_id?: number;
          provisional_role_id?: string | null;
          reason?: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          revision_id?: number;
          wikipedia_language?: string;
          work_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "wikipedia_credit_review_work_id_fkey";
            columns: ["work_id"];
            isOneToOne: false;
            referencedRelation: "work";
            referencedColumns: ["id"];
          },
        ];
      };
      work: {
        Row: {
          actor_id: number | null;
          character_label_id: number | null;
          created_at: string | null;
          created_by: string | null;
          dubbing_project_id: number;
          game_character_id: string | null;
          id: number;
          movie_character_id: string | null;
          note: string | null;
          performance: string | null;
          reviewed_status: string | null;
          show_character_id: string | null;
          status: string | null;
          updated_at: string;
          updated_by: string | null;
          voice_actor_id: number | null;
          character_name: string | null;
          saved_credit_character_name: string | null;
          work_credit_json: Json | null;
        };
        ComputedFields: "character_name" | "saved_credit_character_name" | "work_credit_json";
        Insert: {
          actor_id?: number | null;
          character_label_id?: number | null;
          created_at?: string | null;
          created_by?: string | null;
          dubbing_project_id: number;
          game_character_id?: string | null;
          id?: number;
          movie_character_id?: string | null;
          note?: string | null;
          performance?: string | null;
          reviewed_status?: string | null;
          show_character_id?: string | null;
          status?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          voice_actor_id?: number | null;
        };
        Update: {
          actor_id?: number | null;
          character_label_id?: number | null;
          created_at?: string | null;
          created_by?: string | null;
          dubbing_project_id?: number;
          game_character_id?: string | null;
          id?: number;
          movie_character_id?: string | null;
          note?: string | null;
          performance?: string | null;
          reviewed_status?: string | null;
          show_character_id?: string | null;
          status?: string | null;
          updated_at?: string;
          updated_by?: string | null;
          voice_actor_id?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "work_character_label_id_fkey";
            columns: ["character_label_id"];
            isOneToOne: false;
            referencedRelation: "media_role_labels";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_dubbing_project_id_fkey";
            columns: ["dubbing_project_id"];
            isOneToOne: false;
            referencedRelation: "dubbing_projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_game_character_id_fkey";
            columns: ["game_character_id"];
            isOneToOne: false;
            referencedRelation: "game_characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_movie_character_id_fkey";
            columns: ["movie_character_id"];
            isOneToOne: false;
            referencedRelation: "movie_characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_show_character_id_fkey";
            columns: ["show_character_id"];
            isOneToOne: false;
            referencedRelation: "show_characters";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "work_voice_actor_id_fkey";
            columns: ["voice_actor_id"];
            isOneToOne: false;
            referencedRelation: "voice_actors";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      studios: {
        Row: {
          city: string | null;
          country: string | null;
          created_at: string | null;
          description: string | null;
          id: number;
          logo_url: string | null;
          name: string;
          roles: string[];
          social_media_links: Json | null;
          updated_at: string;
          website_url: string | null;
        };
        ComputedFields: never;
        Insert: {
          city?: string | null;
          country?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: number | null;
          logo_url?: string | null;
          name?: string | null;
          roles?: string[] | null;
          social_media_links?: Json | null;
          updated_at?: string | null;
          website_url?: string | null;
        };
        Update: {
          city?: string | null;
          country?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: number | null;
          logo_url?: string | null;
          name?: string | null;
          roles?: string[] | null;
          social_media_links?: Json | null;
          updated_at?: string | null;
          website_url?: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      admin_dashboard_stats: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_link_user_voice_actor_controlled: {
        Args: {
          p_actor_id: string;
          p_request_id: string;
          p_user_id: string;
          p_voice_actor_id: number;
        };
        Returns: {
          audit_log_id: string;
          created: boolean;
          link_id: string;
          replayed: boolean;
        }[];
      };
      admin_users_page: {
        Args: { p_page: number; p_page_size: number; p_search: string };
        Returns: Json;
      };
      api_contribute_casting: {
        Args: {
          p_actor: string;
          p_body: Json;
          p_preview: boolean;
          p_project: number;
          p_request: string;
          p_token: string;
        };
        Returns: Json;
      };
      api_create_character_for_game_character: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_name?: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_create_character_for_movie_character: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_movie_character_id: string;
          p_name?: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_create_character_for_show_character: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_name?: string;
          p_request_id: string;
          p_show_character_id: string;
        };
        Returns: Json;
      };
      api_create_dubbing_project: {
        Args: {
          p_actor_id: string;
          p_content_id: number;
          p_content_type: string;
          p_language: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string | null;
          language: string;
          project_id: number;
          replayed: boolean;
        }[];
      };
      api_create_game_character: {
        Args: {
          p_actor_id: string;
          p_igdb_character_id: number;
          p_igdb_game_id: number;
          p_name: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_create_internal_media: {
        Args: {
          p_actor_id: string;
          p_brand: string;
          p_description: string;
          p_language: string;
          p_manufacturer: string;
          p_media_type: string;
          p_name: string;
          p_product_line: string;
          p_release_year: number;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_create_movie_character: {
        Args: {
          p_actor_id: string;
          p_name: string;
          p_request_id: string;
          p_tmdb_cast_id?: number;
          p_tmdb_movie_id: number;
          p_tvdb_character_id?: number;
        };
        Returns: Json;
      };
      api_create_show_character: {
        Args: {
          p_actor_id: string;
          p_name: string;
          p_request_id: string;
          p_tmdb_credit_id?: string;
          p_tmdb_show_id: number;
          p_tvdb_character_id?: number;
        };
        Returns: Json;
      };
      api_create_studio: {
        Args: { p_actor_id: string; p_request_id: string; p_updates: Json };
        Returns: Json;
      };
      api_create_trusted_dubbing_project: {
        Args: {
          p_actor_id: string;
          p_content_id: number;
          p_content_type: string;
          p_language: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          language: string;
          project_id: number;
          replayed: boolean;
        }[];
      };
      api_create_voice_actor: {
        Args: {
          p_actor_id: string;
          p_date_of_birth: string;
          p_firstname: string;
          p_lastname: string;
          p_request_id: string;
          p_tmdb_id: number;
          p_wikidata_id: string;
        };
        Returns: Json;
      };
      api_delete_dubbing_project: {
        Args: { p_actor_id: string; p_project_id: number; p_request_id: string };
        Returns: Json;
      };
      api_mutate_credits:
        | { Args: { p_items: Json; p_operation: string; p_user_id: string }; Returns: Json }
        | {
            Args: { p_items: Json; p_operation: string; p_token_id: string; p_user_id: string };
            Returns: Json;
          };
      api_set_game_character_character: {
        Args: {
          p_actor_id: string;
          p_character_id: string | null;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_set_movie_character_character: {
        Args: {
          p_actor_id: string;
          p_character_id: string | null;
          p_expected_updated_at: string;
          p_movie_character_id: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_set_show_character_character: {
        Args: {
          p_actor_id: string;
          p_character_id: string | null;
          p_expected_updated_at: string;
          p_request_id: string;
          p_show_character_id: string;
        };
        Returns: Json;
      };
      api_sync_dubbing_project_crew: {
        Args: { p_actor_id: string; p_assignments: Json; p_dry_run: boolean; p_project_id: number };
        Returns: Json;
      };
      api_update_dubbing_project: {
        Args: { p_actor_id: string; p_project_id: number; p_request_id: string; p_updates: Json };
        Returns: Json;
      };
      api_update_game_character_references: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_references: Json;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_update_movie_character_references: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_movie_character_id: string;
          p_references: Json;
          p_request_id: string;
        };
        Returns: Json;
      };
      api_update_show_character_references: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_references: Json;
          p_request_id: string;
          p_show_character_id: string;
        };
        Returns: Json;
      };
      api_update_studio: {
        Args: { p_actor_id: string; p_request_id: string; p_studio_id: number; p_updates: Json };
        Returns: Json;
      };
      apply_extracted_credits: {
        Args: {
          p_content_id: number;
          p_content_type: string;
          p_credits: Json;
          p_dubbing_language: string;
        };
        Returns: Json;
      };
      apply_voice_actor_merge: {
        Args: {
          p_field_sources: Json;
          p_keep_id: number;
          p_origin?: string;
          p_other_ids: number[];
          p_preview_token: string;
          p_reason: string;
          p_request_id: string;
          p_user_id: string;
        };
        Returns: Json;
      };
      apply_wikipedia_credits: {
        Args: {
          p_content_id: number;
          p_content_type: string;
          p_credits: Json;
          p_language: string;
          p_page_id: number;
          p_revision_id: number;
          p_wikipedia_language: string;
        };
        Returns: Json;
      };
      archive_media_queue_message: {
        Args: { p_msg_id: number; p_queue_name: string };
        Returns: boolean;
      };
      archive_media_queue_message_with_error: {
        Args: { p_error: string; p_msg_id: number; p_queue_name: string };
        Returns: boolean;
      };
      archive_media_queue_messages: {
        Args: { p_msg_ids: number[]; p_queue_name: string };
        Returns: number;
      };
      archive_wiki_check_with_outcome: {
        Args: {
          p_archive_details: string;
          p_archive_reason: string;
          p_candidate_sections: Json;
          p_detected_regions: Json;
          p_msg_id: number;
        };
        Returns: boolean;
      };
      archive_wiki_scan_with_outcome: {
        Args: {
          p_archive_details: string;
          p_archive_reason: string;
          p_candidate_sections: Json;
          p_detected_regions: Json;
          p_msg_id: number;
        };
        Returns: boolean;
      };
      audit_voice_actor_work_mutation: {
        Args: {
          p_action: string;
          p_after: Json;
          p_before: Json;
          p_metadata: Json;
          p_request_fingerprint: string;
          p_request_id: string;
          p_user_id: string;
          p_work_id: number;
        };
        Returns: string;
      };
      character_name: {
        Args: {
          credit: Omit<
            Database["public"]["Tables"]["work"]["Row"],
            Database["public"]["Tables"]["work"]["ComputedFields"]
          >;
        };
        Returns: string;
      };
      character_search_text: { Args: { p_labels: Json; p_name: string }; Returns: string };
      claim_gamification_task: {
        Args: { p_category: string; p_excluded_entities?: string[]; p_user_id: string };
        Returns: {
          category: string;
          claim_id: string;
          expires_at: string;
          task: Json;
        }[];
      };
      claim_gamification_task_retry_safe: {
        Args: { p_category: string; p_excluded_entities?: string[]; p_user_id: string };
        Returns: {
          category: string;
          claim_id: string;
          expires_at: string;
          task: Json;
        }[];
      };
      clear_media_queue: { Args: Record<PropertyKey, never>; Returns: boolean };
      consume_gamification_task_claim: {
        Args: { p_claim_id: string; p_user_id: string };
        Returns: {
          category: string;
          entity_id: string;
        }[];
      };
      controlled_save_metadata: {
        Args: { p_actor_id: string; p_entity_type: string; p_payload: Json; p_request_id?: string };
        Returns: Json;
      };
      controlled_save_studio: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string | null;
          p_request_id: string;
          p_studio_id: number | null;
          p_updates: Json;
        };
        Returns: {
          audit_log_id: string;
          replayed: boolean;
          studio_id: number;
        }[];
      };
      controlled_save_toy_metadata: {
        Args: {
          p_actor_id: string;
          p_content_id: number;
          p_expected_updated_at: string | null;
          p_payload: Json;
          p_request_id: string;
        };
        Returns: Json;
      };
      controlled_set_studio_logo: {
        Args: {
          p_actor_id: string;
          p_author?: string;
          p_expected_previous?: string;
          p_license?: string;
          p_new_path: string;
          p_source_url?: string;
          p_studio_id: number;
        };
        Returns: {
          audit_log_id: string;
          previous_logo: string;
        }[];
      };
      controlled_set_voice_actor_picture: {
        Args: {
          p_actor_id: string;
          p_author?: string;
          p_expected_previous?: string;
          p_license?: string;
          p_new_path: string;
          p_source_url?: string;
          p_voice_actor_id: number;
        };
        Returns: {
          audit_log_id: string;
          previous_picture: string;
        }[];
      };
      controlled_set_voice_actor_picture_credit: {
        Args: {
          p_actor_id: string;
          p_author: string;
          p_expected_picture: string;
          p_license: string;
          p_source_url: string;
          p_voice_actor_id: number;
        };
        Returns: string;
      };
      controlled_update_voice_actor: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_payload: Json;
          p_request_id: string;
          p_voice_actor_id: number;
        };
        Returns: Json;
      };
      create_character_for_game_character: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_name?: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          character_id: string;
          game_character_id: string;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      create_game_character: {
        Args: { p_actor_id: string; p_igdb_game_id: number; p_name: string; p_request_id: string };
        Returns: {
          audit_log_id: string;
          game_character_id: string;
          replayed: boolean;
        }[];
      };
      create_internal_dubbing_project: {
        Args: {
          p_actor_id: string;
          p_brand: string;
          p_description: string;
          p_language: string;
          p_manufacturer: string;
          p_media_type: string;
          p_name: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          content_id: number;
          project_id: number;
          replayed: boolean;
        }[];
      };
      create_internal_dubbing_project_with_metadata: {
        Args: {
          p_actor_id: string;
          p_brand: string;
          p_cover_url: string;
          p_description: string;
          p_language: string;
          p_manufacturer: string;
          p_media_type: string;
          p_name: string;
          p_product_line: string;
          p_release_year: number;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          content_id: number;
          metadata_updated_at: string;
          project_id: number;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      create_voice_actor_work_link:
        | {
            Args: {
              p_actor_person_id: number;
              p_character_name: string;
              p_content_id: number;
              p_content_type: string;
              p_language: string;
              p_performance: string;
              p_request_id: string;
              p_user_id: string;
              p_voice_actor_id: number;
            };
            Returns: {
              audit_log_id: string;
              project_id: number;
              replayed: boolean;
              work_id: number;
            }[];
          }
        | {
            Args: {
              p_actor_person_id: number;
              p_character_name: string;
              p_content_id: number;
              p_content_type: string;
              p_game_character_id: string;
              p_language: string;
              p_performance: string;
              p_request_id: string;
              p_user_id: string;
              p_voice_actor_id: number;
            };
            Returns: {
              audit_log_id: string;
              project_id: number;
              replayed: boolean;
              work_id: number;
            }[];
          }
        | {
            Args: {
              p_actor_person_id: number;
              p_character_name: string;
              p_content_id: number;
              p_content_type: string;
              p_game_character_id: string;
              p_language: string;
              p_movie_character_id: string;
              p_performance: string;
              p_request_id: string;
              p_show_character_id?: string;
              p_user_id: string;
              p_voice_actor_id: number;
            };
            Returns: {
              audit_log_id: string;
              project_id: number;
              replayed: boolean;
              work_id: number;
            }[];
          };
      delay_media_queue_message: {
        Args: { p_delay_seconds?: number; p_msg_id: number; p_queue_name: string };
        Returns: boolean;
      };
      delete_media_queue_item: { Args: { p_id: number; p_queue_name?: string }; Returns: boolean };
      delete_user_voice_actor_link_controlled: {
        Args: {
          p_actor_id: string;
          p_expected_link_id: string;
          p_request_id: string;
          p_user_id: string;
          p_voice_actor_id: number;
        };
        Returns: {
          audit_log_id: string;
          deleted: boolean;
          replayed: boolean;
        }[];
      };
      delete_voice_actor_work_link: {
        Args: {
          p_expected_updated_at?: string;
          p_request_id: string;
          p_user_id: string;
          p_work_id: number;
        };
        Returns: {
          audit_log_id: string;
          replayed: boolean;
          work_id: number;
        }[];
      };
      dmetaphone: { Args: { "": string }; Returns: string };
      dmetaphone_alt: { Args: { "": string }; Returns: string };
      dubbing_project_completeness: {
        Args: {
          dp: Omit<
            Database["public"]["Tables"]["dubbing_projects"]["Row"],
            Database["public"]["Tables"]["dubbing_projects"]["ComputedFields"]
          >;
        };
        Returns: number;
      };
      enqueue_media_extract: {
        Args: {
          p_dubbing_language?: string;
          p_episode_number?: number;
          p_is_manual?: boolean;
          p_language: string;
          p_media_type: string;
          p_page_id: number;
          p_requested_by?: string;
          p_scan_metadata?: Json;
          p_season_number?: number;
          p_section_indexes: Json;
          p_tmdb_id: number;
          p_wikipedia_language?: string;
        };
        Returns: number;
      };
      enqueue_media_fetch: {
        Args: {
          p_dubbing_language?: string;
          p_episode_number?: number;
          p_is_manual?: boolean;
          p_language?: string;
          p_media_type: string;
          p_page_title?: string;
          p_poster_path?: string;
          p_requested_by?: string;
          p_season_number?: number;
          p_title?: string;
          p_tmdb_id: number;
          p_wiki_id?: string;
          p_wikipedia_language?: string;
        };
        Returns: number;
      };
      enqueue_media_fetch_on_navigate: {
        Args: {
          p_cooldown?: string;
          p_media_type: string;
          p_poster_path?: string;
          p_title?: string;
          p_tmdb_id: number;
          p_wiki_id?: string;
        };
        Returns: number;
      };
      find_duplicate_voice_actors_rpc: { Args: Record<PropertyKey, never>; Returns: Json };
      find_duplicate_work_groups: {
        Args: { p_after_group_id?: number; p_limit?: number };
        Returns: Json;
      };
      find_or_create_dubbing_project: {
        Args: {
          p_actor_id: string;
          p_content_id: number;
          p_content_type: string;
          p_language: string;
          p_request_id: string;
          p_voice_actor_id: number | null;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
        }[];
      };
      find_voice_actor_duplicate_candidates: {
        Args: { p_id: number; p_limit: number };
        Returns: Json;
      };
      find_voice_actor_merge_survivor: { Args: { p_id: number }; Returns: number };
      find_work_role_identity_matches: {
        Args: {
          p_character_id: number | null;
          p_character_name: string | null;
          p_work_ids: number[];
        };
        Returns: number[];
      };
      get_entity_history: {
        Args: { p_entity_id: number; p_entity_type: string; p_limit?: number };
        Returns: {
          action: string;
          created_at: string;
          entity_id: string;
          entity_type: string;
          id: string;
          new_value: Json;
          previous_value: Json;
          reverted_at: string;
          user_name: string;
        }[];
      };
      get_known_content_ids: { Args: Record<PropertyKey, never>; Returns: Json };
      get_media_queue_depth: { Args: { p_queue_name?: string }; Returns: number };
      get_media_queue_items: {
        Args: { p_limit?: number; p_offset?: number; p_queue_name?: string; p_status?: string };
        Returns: {
          archive_details: string;
          archive_reason: string;
          candidate_sections: Json;
          created_at: string;
          detected_regions: Json;
          dubbing_language: string;
          episode_number: number;
          error_message: string;
          id: number;
          is_manual: boolean;
          language: string;
          media_type: string;
          queue_name: string;
          read_ct: number;
          requested_by: string;
          season_number: number;
          status: string;
          tmdb_id: number;
          wikipedia_language: string;
        }[];
      };
      get_media_queue_locked_count: { Args: { p_queue_name?: string }; Returns: number };
      get_media_queue_stats: { Args: Record<PropertyKey, never>; Returns: Json };
      get_media_queue_status: {
        Args: {
          p_dubbing_language?: string;
          p_episode_number?: number;
          p_language?: string;
          p_media_type: string;
          p_season_number?: number;
          p_tmdb_id: number;
          p_wikipedia_language?: string;
        };
        Returns: string;
      };
      get_ready_media_queues: { Args: Record<PropertyKey, never>; Returns: string[] };
      get_recent_contributions: {
        Args: { limit_param?: number };
        Returns: {
          action: string;
          created_at: string;
          entity_id: string;
          entity_name: string;
          entity_type: string;
          id: string;
          points_awarded: number;
          user_name: string;
        }[];
      };
      get_top_contributors: {
        Args: { limit_param?: number };
        Returns: {
          raw_user_meta_data: Json;
          score: number;
          user_id: string;
        }[];
      };
      get_top_voice_actors: {
        Args: { limit_param?: number };
        Returns: {
          role_count: number;
          voice_actor: Json;
        }[];
      };
      get_trending_voice_actors:
        | {
            Args: { limit_param?: number; months_param?: number };
            Returns: {
              voice_actor: Json;
              work_count: number;
            }[];
          }
        | {
            Args: { limit_param: number; since_param: string };
            Returns: {
              voice_actor: Json;
              work_count: number;
            }[];
          };
      get_work_votes_with_user: {
        Args: { p_user_id?: string; p_work_ids: number[] };
        Returns: {
          down_count: number;
          up_count: number;
          user_vote: string;
          work_id: number;
        }[];
      };
      is_valid_dubbing_language: { Args: { p_language: string }; Returns: boolean };
      lock_media_queue_identity: {
        Args: {
          p_dubbing_language: string;
          p_episode_number: number;
          p_media_type: string;
          p_queue: string;
          p_season_number: number;
          p_tmdb_id: number;
          p_wikipedia_language: string;
        };
        Returns: undefined;
      };
      match_voice_actor: {
        Args: { p_firstname: string; p_lastname: string };
        Returns: {
          awards: string | null;
          bio: string | null;
          created_at: string | null;
          created_by: string | null;
          date_of_birth: string | null;
          duplicate_first_name_tokens: string[] | null;
          duplicate_last_name_tokens: string[] | null;
          firstname: string;
          id: number;
          lastname: string;
          nationality: string | null;
          profile_picture: string | null;
          social_media_links: Json | null;
          status: Database["public"]["Enums"]["voice_actor_status"] | null;
          tmdb_id: number | null;
          updated_at: string | null;
          updated_by: string | null;
          wikidata_id: string | null;
          years_active: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "voice_actors";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      merge_voice_actor_duplicates_atomic: {
        Args: { p_keep_id: number; p_other_ids: number[]; p_updates?: Json };
        Returns: Json;
      };
      merge_work_duplicates_atomic: {
        Args: { p_admin_id: string; p_canonical_id: number; p_updates: Json; p_work_ids: number[] };
        Returns: Json;
      };
      normalize_actor_name: { Args: { str: string }; Returns: string };
      page_media_catalog: {
        Args: { p_content_type: string; p_page: number; p_page_size: number };
        Returns: {
          content_ids: number[];
          page: number;
          page_size: number;
          total_items: number;
          total_pages: number;
        }[];
      };
      pop_media_queue_batch: {
        Args: { p_batch_size: number; p_queue_name: string; p_vt_seconds: number };
        Returns: {
          enqueued_at: string;
          message: Json;
          msg_id: number;
          read_ct: number;
          vt: string;
        }[];
      };
      pop_media_queue_message: {
        Args: { p_queue_name: string; p_vt_seconds?: number };
        Returns: {
          enqueued_at: string;
          message: Json;
          msg_id: number;
          read_ct: number;
          vt: string;
        }[];
      };
      preview_voice_actor_merge: {
        Args: { p_keep_id: number; p_other_ids: number[] };
        Returns: Json;
      };
      prioritize_media_queue_item: {
        Args: { p_id: number; p_queue_name: string };
        Returns: boolean;
      };
      reprocess_legacy_wiki_check_reviews: {
        Args: Record<PropertyKey, never>;
        Returns: {
          archived_msg_id: number;
          outcome: string;
          queued_msg_id: number;
          tmdb_id: number;
        }[];
      };
      require_voice_actor_work_permission: {
        Args: { p_user_id: string; p_voice_actor_id: number };
        Returns: boolean;
      };
      resolve_wikipedia_credit_review: {
        Args: {
          p_action: string;
          p_actor_id: number | null;
          p_admin_id: string;
          p_existing_work_id: number | null;
          p_review_id: number;
          p_role_id: string | null;
          p_role_name: string | null;
          p_voice_actor_id: number | null;
        };
        Returns: number;
      };
      revert_contribution_audit: {
        Args: { p_admin_id: string; p_audit_log_id: string };
        Returns: string;
      };
      save_admin_credit_import: {
        Args: {
          p_admin_id: string;
          p_character_name: string | null;
          p_content_id: number;
          p_content_type: string;
          p_language: string;
          p_request_id: string;
          p_voice_actor_firstname: string | null;
          p_voice_actor_id: number | null;
          p_voice_actor_lastname: string | null;
          p_work_actor_id: number | null;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
          voice_actor_id: number;
          work_id: number;
        }[];
      };
      save_dubbing_project_editor: {
        Args: {
          p_actor_id: string;
          p_cast: Json;
          p_crew: Json;
          p_expected_updated_at: string;
          p_project: Json;
          p_project_id: number;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      save_dubbing_project_editor_with_characters: {
        Args: {
          p_actor_id: string;
          p_cast: Json;
          p_crew: Json;
          p_expected_updated_at: string;
          p_new_game_characters: Json;
          p_project: Json;
          p_project_id: number;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      save_dubbing_project_editor_with_movie_characters: {
        Args: {
          p_actor_id: string;
          p_cast: Json;
          p_crew: Json;
          p_expected_updated_at: string;
          p_new_movie_characters: Json;
          p_project: Json;
          p_project_id: number;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      save_dubbing_project_editor_with_show_characters: {
        Args: {
          p_actor_id: string;
          p_cast: Json;
          p_crew: Json;
          p_expected_updated_at: string;
          p_new_show_characters: Json;
          p_project: Json;
          p_project_id: number;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          project_id: number;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      save_regional_project_actor_assignments:
        | {
            Args: {
              p_content_id: number;
              p_content_type: string;
              p_dubbing_language: string;
              p_operations: Json;
            };
            Returns: number;
          }
        | {
            Args: {
              p_actor_id: string;
              p_content_id: number;
              p_content_type: string;
              p_dubbing_language: string;
              p_operations: Json;
              p_request_id: string;
            };
            Returns: number;
          };
      saved_credit_character_name: {
        Args: {
          credit: Omit<
            Database["public"]["Tables"]["work"]["Row"],
            Database["public"]["Tables"]["work"]["ComputedFields"]
          >;
        };
        Returns: string;
      };
      search_characters: {
        Args: { p_limit?: number; p_query: string };
        Returns: {
          id: string;
          localized_names: Json;
          name: string;
          role_count: number;
        }[];
      };
      search_fold: { Args: { p_text: string }; Returns: string };
      search_voice_actors: {
        Args: { p_limit?: number; p_query: string };
        Returns: {
          awards: string | null;
          bio: string | null;
          created_at: string | null;
          created_by: string | null;
          date_of_birth: string | null;
          duplicate_first_name_tokens: string[] | null;
          duplicate_last_name_tokens: string[] | null;
          firstname: string;
          id: number;
          lastname: string;
          nationality: string | null;
          profile_picture: string | null;
          social_media_links: Json | null;
          status: Database["public"]["Enums"]["voice_actor_status"] | null;
          tmdb_id: number | null;
          updated_at: string | null;
          updated_by: string | null;
          wikidata_id: string | null;
          years_active: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "voice_actors";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      search_words_match: {
        Args: { p_fuzzy: boolean; p_text: string; p_words: string[] };
        Returns: boolean;
      };
      set_game_cast_order: {
        Args: {
          p_actor_id: string;
          p_character_ids: string[];
          p_expected_version: number;
          p_igdb_game_id: number;
          p_origin: string;
        };
        Returns: Json;
      };
      set_game_character_character: {
        Args: {
          p_actor_id: string;
          p_character_id: string | null;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          character_id: string | null;
          game_character_id: string;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      show_limit: { Args: Record<PropertyKey, never>; Returns: number };
      show_trgm: { Args: { "": string }; Returns: string[] };
      skip_gamification_task_retry_safe: {
        Args: {
          p_category: string;
          p_excluded_entities?: string[];
          p_skip_claim_id: string;
          p_user_id: string;
        };
        Returns: {
          category: string;
          claim_id: string;
          expires_at: string;
          task: Json;
        }[];
      };
      soundex: { Args: { "": string }; Returns: string };
      submit_contribution_task: {
        Args: { p_answer: Json; p_claim_id: string; p_user_id: string };
        Returns: {
          result_applied: boolean;
          result_category: string;
          result_decision: string;
          result_points: number;
          result_status: string;
        }[];
      };
      submit_gamification_task_contribution: {
        Args: { p_claim_id: string; p_is_admin?: boolean; p_updates: Json; p_user_id: string };
        Returns: {
          points_awarded: number;
          status: string;
        }[];
      };
      submit_gamification_task_contribution_retry_safe: {
        Args: {
          p_claim_id: string;
          p_is_admin: boolean;
          p_submission_fingerprint: string;
          p_updates: Json;
          p_user_id: string;
        };
        Returns: {
          points_awarded: number;
          replayed: boolean;
          status: string;
        }[];
      };
      text_soundex: { Args: { "": string }; Returns: string };
      unaccent: { Args: { "": string }; Returns: string };
      update_character_names: {
        Args: {
          p_actor_id: string;
          p_character_id: string;
          p_expected_updated_at: string;
          p_localized_names?: Json;
          p_name?: string;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          character_id: string;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      update_game_character_references: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_game_character_id: string;
          p_references: Json;
          p_request_id: string;
        };
        Returns: {
          audit_log_id: string;
          game_character_id: string;
          replayed: boolean;
          updated_at: string;
        }[];
      };
      update_voice_actor_work_credit: {
        Args: {
          p_changes: Json;
          p_expected_updated_at: string;
          p_request_id: string;
          p_user_id: string;
          p_work_id: number;
        };
        Returns: {
          audit_log_id: string;
          replayed: boolean;
          work_id: number;
        }[];
      };
      update_voice_actor_work_performance: {
        Args: {
          p_expected_updated_at: string;
          p_performance: string;
          p_request_id: string;
          p_user_id: string;
          p_work_id: number;
        };
        Returns: {
          audit_log_id: string;
          replayed: boolean;
          work_id: number;
        }[];
      };
      update_work_review_status_controlled: {
        Args: {
          p_actor_id: string;
          p_expected_updated_at: string;
          p_request_id: string | null;
          p_reviewed_status: string;
          p_work_id: number;
        };
        Returns: {
          audit_log_id: string | null;
          replayed: boolean;
          work_id: number;
        }[];
      };
      voice_actor_completeness: {
        Args: {
          va: Omit<
            Database["public"]["Tables"]["voice_actors"]["Row"],
            Database["public"]["Tables"]["voice_actors"]["ComputedFields"]
          >;
        };
        Returns: number;
      };
      voice_actor_name: {
        Args: { "": Database["public"]["Tables"]["voice_actors"]["Row"] };
        Returns: {
          error: true;
        } & "the function public.voice_actor_name with parameter or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache";
      };
      voice_actor_search_text: {
        Args: { p_firstname: string; p_lastname: string };
        Returns: string;
      };
      work_assignment_role_identity_key: {
        Args: { p_character_id: number; p_character_name: string; p_game_character_id: string };
        Returns: string;
      };
      work_contribution_privilege: {
        Args: { p_user_id: string; p_voice_actor_id: number };
        Returns: boolean;
      };
      work_credit_json: {
        Args: {
          credit: Omit<
            Database["public"]["Tables"]["work"]["Row"],
            Database["public"]["Tables"]["work"]["ComputedFields"]
          >;
        };
        Returns: Json;
      };
      work_credit_role_key: {
        Args: {
          p_character_name: string;
          p_game_character_id: string;
          p_movie_character_id: string;
          p_show_character_id: string;
        };
        Returns: string;
      };
      work_role_identity_key: {
        Args: { p_character_id: number; p_character_name: string };
        Returns: string;
      };
    };
    Enums: {
      user_report_status: "pending" | "resolved" | "dismissed";
      voice_actor_status: "active" | "not contacted" | "not answered";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      user_report_status: ["pending", "resolved", "dismissed"],
      voice_actor_status: ["active", "not contacted", "not answered"],
    },
  },
} as const;
