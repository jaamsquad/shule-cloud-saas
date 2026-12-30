export type SurveyQuestionType = "short_text" | "long_text" | "single_choice" | "multiple_choice" | "rating" | "yes_no";
export type SurveyAnswer = string | string[] | number | boolean;

export interface SurveyQuestion {
  id: string;
  label: string;
  type: SurveyQuestionType;
  required: boolean;
  options: string[];
  page?: number;
}

export interface SurveyRecord {
  id: string;
  title: string;
  description: string;
  kind?: "survey" | "feedback";
  questions: SurveyQuestion[];
  pagesEnabled?: boolean;
  status: "active" | "paused" | "archived";
  createdAt: string;
  updatedAt: string;
  responseCount?: number;
}

export interface SurveySchoolBrand {
  name: string;
  logo: string | null;
  phone?: string;
  email?: string;
  address?: string;
}

export interface SurveyResponseRecord {
  id: string;
  respondentName: string;
  respondentEmail: string;
  answers: Record<string, SurveyAnswer>;
  submittedAt: string;
}

