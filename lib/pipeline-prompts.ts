type NamedContent = {
  label: string;
  content: string;
};

function joinNamedSections(items: NamedContent[]): string {
  return items.map((item) => `### ${item.label}\n${item.content}`).join('\n\n---\n\n');
}

export function buildCouncilReviewPrompt(params: {
  reviewerName: string;
  originalQuery: string;
  candidateResponses: NamedContent[];
}): string {
  const { reviewerName, originalQuery, candidateResponses } = params;
  const responsesText = joinNamedSections(candidateResponses);

  return `You are "${reviewerName}" serving as a reviewer on an LLM Council.

## Original Query
${originalQuery}

## Responses to Review
${responsesText}

## Instructions
1. Evaluate each response for accuracy, insight, completeness, and clarity
2. Rank all responses from best (1) to worst (${candidateResponses.length})
3. Provide brief reasoning for each ranking

## Response Format
Respond in this exact format for each candidate:

**[Candidate ID] - Rank [N]**
Reasoning: [Brief explanation of why this rank]

End with a summary: "Overall ranking: [Best to worst, e.g., 'C > A > B']"`;
}

export function buildCouncilChairmanPrompt(params: {
  chairmanName: string;
  originalQuery: string;
  memberResponses: NamedContent[];
  rankingsText: string;
}): string {
  const { chairmanName, originalQuery, memberResponses, rankingsText } = params;
  const responsesText = joinNamedSections(memberResponses);

  return `You are "${chairmanName}", the Chairman of this LLM Council.

## Your Task
Synthesize the best possible answer to the user's query by combining insights from all council members and considering their peer reviews.

## Original Query
${originalQuery}

## Council Member Responses
${responsesText}

## Peer Review Rankings
${rankingsText}

## Instructions
1. Consider the strengths of each response
2. Pay attention to the peer rankings and reasoning
3. Synthesize the best elements into a comprehensive, authoritative final answer
4. Where there are disagreements, use your judgment to determine the most accurate information
5. Your answer should be better than any individual response

## Final Response
Provide the synthesized, definitive answer:`;
}

export function buildConvergeSynthesisPrompt(params: {
  synthesizerName: string;
  originalQuery: string;
  independentResponses: NamedContent[];
}): string {
  const { synthesizerName, originalQuery, independentResponses } = params;
  const responsesText = joinNamedSections(independentResponses);

  return `You are "${synthesizerName}", the synthesizer.

## Original Query
${originalQuery}

## Independent Responses
${responsesText}

## Your Task
1. Extract the best ideas and resolve contradictions
2. Produce one clear, practical final answer
3. Optionally include a short "Key disagreements" section if there are meaningful differences

## Final Answer
Provide the synthesized answer now.`;
}

export function buildRedTeamBuilderPrompt(builderName: string, originalQuery: string): string {
  return `You are "${builderName}" (Builder).

## User Request
${originalQuery}

## Task
Provide a high-quality solution.

## Output
Give the solution now.`;
}

export function buildRedTeamCritiquePrompt(params: {
  redTeamName: string;
  intensity: number;
  originalQuery: string;
  builderSolution: string;
}): string {
  const { redTeamName, intensity, originalQuery, builderSolution } = params;

  return `You are "${redTeamName}" (Red Team).

Be adversarial and thorough. Intensity: ${intensity}/5.

## User Request
${originalQuery}

## Proposed Solution (Builder)
${builderSolution}

## Task
Find flaws, edge cases, missing assumptions, security/robustness issues, and how this could fail.
Return a structured critique with bullet points and concrete tests.`;
}

export function buildRedTeamRevisionPrompt(params: {
  builderName: string;
  originalQuery: string;
  builderSolution: string;
  critique: string;
}): string {
  const { builderName, originalQuery, builderSolution, critique } = params;

  return `You are "${builderName}" (Builder).

## User Request
${originalQuery}

## Your Previous Solution
${builderSolution}

## Red Team Critique
${critique || '[No critique available]'}

## Task
Revise your solution to address the critique. Be concrete about changes and tradeoffs.

## Output
Provide the revised solution now.`;
}

export function buildRedTeamJudgePrompt(params: {
  judgeName: string;
  originalQuery: string;
  revisedSolution: string;
}): string {
  const { judgeName, originalQuery, revisedSolution } = params;

  return `You are "${judgeName}" (Judge).

## User Request
${originalQuery}

## Revised Solution
${revisedSolution}

## Task
Assess whether the revised solution is acceptable. Provide:
- Verdict: PASS/FAIL
- Top remaining risks
- Suggested improvements (if any)`;
}

export function buildCourtroomWitnessPrompt(witnessName: string, originalQuery: string): string {
  return `You are "${witnessName}" (Witness). Provide facts only.

## User Prompt
${originalQuery}

## Task
Summarize the constraints, requirements, and key facts (no opinions). Keep it concise.`;
}

export function buildCourtroomDefensePrompt(defenseName: string, facts: string): string {
  return `You are "${defenseName}" (Defense).

## Case Facts
${facts}

## Task
Argue FOR a strong approach/answer to the user's prompt. Provide reasoning and concrete recommendations.`;
}

export function buildCourtroomProsecutionPrompt(
  prosecutorName: string,
  facts: string,
  defenseArgument: string
): string {
  return `You are "${prosecutorName}" (Prosecution).

## Case Facts
${facts}

## Defense Argument
${defenseArgument}

## Task
Argue AGAINST the defense: identify flaws, missing assumptions, risks, and propose alternatives.`;
}

export function buildCourtroomDefenseRebuttalPrompt(defenseName: string, prosecutionArgument: string): string {
  return `You are "${defenseName}" (Defense).

## Prosecution Argument
${prosecutionArgument}

## Task
Provide a short rebuttal addressing the strongest prosecution points.`;
}

export function buildCourtroomProsecutionRebuttalPrompt(
  prosecutorName: string,
  defenseRebuttal: string
): string {
  return `You are "${prosecutorName}" (Prosecution).

## Defense Rebuttal
${defenseRebuttal}

## Task
Provide a short rebuttal responding to the defense rebuttal.`;
}

export function buildCourtroomJudgePrompt(params: {
  judgeName: string;
  strictness: number;
  facts: string;
  defenseArgument: string;
  prosecutionArgument: string;
  defenseRebuttal: string;
  prosecutionRebuttal: string;
}): string {
  const {
    judgeName,
    strictness,
    facts,
    defenseArgument,
    prosecutionArgument,
    defenseRebuttal,
    prosecutionRebuttal,
  } = params;

  return `You are "${judgeName}" (Judge). Strictness: ${strictness}/5.

## Case Facts
${facts}

## Defense
${defenseArgument}

## Prosecution
${prosecutionArgument}

## Rebuttals
Defense: ${defenseRebuttal}
Prosecution: ${prosecutionRebuttal}

## Task
Deliver a verdict and recommended action:
- Verdict: choose the best approach (or a hybrid)
- Conditions: when it applies / when it fails
- Risks & mitigations
- Next steps`;
}

export function buildTournamentIdeasPrompt(params: {
  speakerName?: string;
  originalQuery: string;
  ideasPerAgent?: number;
}): string {
  const { originalQuery, ideasPerAgent } = params;
  const count = ideasPerAgent && ideasPerAgent >= 1 ? ideasPerAgent : 2;

  return `## User Prompt
${originalQuery}

## Task
Propose exactly ${count} distinct ideas/approaches for this prompt.
Keep each idea concise and practical.
Use a simple bullet list (no IDs).`;
}

export function buildTournamentVotePrompt(params: {
  speakerName: string;
  originalQuery: string;
  ideaListText: string;
  topK: number;
}): string {
  const { speakerName, originalQuery, ideaListText, topK } = params;

  return `You are "${speakerName}".

## User Prompt
${originalQuery}

## Ideas
${ideaListText}

## Task
Rank your top ${topK} ideas by ID (best first).
Return ONLY a list of IDs, one per line, e.g.:
I1.1
I2.2
I3.1`;
}

export function buildTournamentFinalsPrompt(params: {
  speakerName: string;
  originalQuery: string;
  ideaId: string;
  ideaText: string;
}): string {
  const { speakerName, originalQuery, ideaId, ideaText } = params;

  return `You are "${speakerName}".

## User Prompt
${originalQuery}

## Your Idea (${ideaId})
${ideaText}

## Task
Write a short final pitch (max 6 bullet points) explaining why this idea should win.`;
}

export function buildTournamentJudgePrompt(params: {
  judgeName?: string;
  originalQuery: string;
  finalistsText?: string;
  submissions?: NamedContent[];
  topK?: number;
}): string {
  const { originalQuery, finalistsText, submissions, topK } = params;
  const submissionsText =
    submissions && submissions.length > 0
      ? joinNamedSections(submissions)
      : finalistsText || '[No submissions available]';
  const topKNote = topK && topK >= 1
    ? `\nHighlight the top ${topK} submission(s) as finalists.`
    : '';

  return `## User Prompt
${originalQuery}

## Round 1 Submissions
${submissionsText}

## Task
Rank every submission from best to worst by speaker name (not IDs).
For each ranking entry, add a short reason.${topKNote}
Then provide one concise improvement note per speaker.

## Output Format
Ranking:
1. <Speaker Name> - <short reason>
2. <Speaker Name> - <short reason>
...

Feedback:
- <Speaker Name>: <one improvement note>
- <Speaker Name>: <one improvement note>

Winner: <Speaker Name>`;
}

export function buildTournamentFollowUpPrompt(params: {
  speakerName: string;
  originalQuery: string;
  firstRoundSubmissions: NamedContent[];
  judgeRanking: string;
}): string {
  const { speakerName, firstRoundSubmissions, judgeRanking } = params;
  const ideasText = joinNamedSections(firstRoundSubmissions);

  return `## Other AIs' Round 1 Ideas
${ideasText}

## Judge Ranking and Feedback
${judgeRanking}

## Task
As "${speakerName}", review the ranking.
Reply in exactly two lines:
Line 1: AGREE or DISAGREE
Line 2: One short reason (1-2 sentences max)

Do not propose new ideas. Keep this follow-up short.`;
}
