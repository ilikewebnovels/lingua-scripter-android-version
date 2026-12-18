export interface GlossaryEntry {
  original: string;
  translation: string;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  profilePic?: string;
  lastChapterId?: string;
  lastChapterTitle?: string;
}

export interface Chapter {
  id: string;
  projectId: string;
  chapterNumber: number;
  title: string;
  originalText: string;
  translatedText: string;
  createdAt: number;
  updatedAt: number;
}

export interface Character {
  id: string;
  name: string;
  translatedName: string;
  gender: string;
  pronouns: string;
}
