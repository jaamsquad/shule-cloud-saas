export type SurveyQuestionType = "short_text" | "long_text" | "single_choice" | "multiple_choice" | "rating" | "yes_no";
export type SurveyAnswer = string | string[] | number | boolean;

export interface SurveyQuestion {
  id: string;
  label: string;
  type: SurveyQuestionType;
  required: boolean;
  options: string[];
}

export interface SurveyRecord {
  id: string;
  title: string;
  description: string;
  questions: SurveyQuestion[];
  status: "active" | "paused" | "archived";
  createdAt: string;
  updatedAt: string;
  responseCount?: number;
}

export interface SurveySchoolBrand {
  name: string;
  logo: string | null;
}

export interface SurveyResponseRecord {
  id: string;
  respondentName: string;
  respondentEmail: string;
  answers: Record<string, SurveyAnswer>;
  submittedAt: string;
}

