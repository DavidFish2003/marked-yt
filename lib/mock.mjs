// Used only when MOCK_AI=1 (local testing without an API key).
export function mockQuiz({ count, types }) {
  const qs = [];
  for (let i = 0; i < count; i++) {
    const type = types[i % types.length];
    qs.push({
      id: `q${i + 1}`, type, skill: ["recall", "understanding", "application"][i % 3], difficulty: "medium",
      prompt: type === "fill_blank" ? `The network's input layer has ____ neurons (mock ${i + 1}).` : `Mock question ${i + 1}: what does the video say about neurons?`,
      options: type === "mcq" ? ["A number between 0 and 1", "A weight", "A bias", "A layer"] : null,
      correct_index: type === "mcq" ? 0 : null,
      correct_bool: type === "true_false" ? true : null,
      accepted_answers: type === "fill_blank" ? ["784", "seven hundred eighty-four"] : null,
      model_answer: "A neuron holds a number between 0 and 1, its activation.",
      key_points: ["holds a number", "between 0 and 1"],
      explanation: "The video defines a neuron as a thing that holds a number.",
      source_quote: "a neuron is a thing that holds a number",
      timestamp: 60 + i * 45,
    });
  }
  return {
    title: "Mock quiz", summary: "A mock summary.",
    key_ideas: [{ idea: "Neurons hold numbers", timestamp: 60 }, { idea: "Layers detect patterns", timestamp: 300 }, { idea: "Weights and biases", timestamp: 600 }],
    questions: qs,
  };
}
export const mockGrades = (items) => items.map((it) => ({
  id: it.id, score: 60, accuracy: 70, completeness: 50, similarity: 65, verdict: "partial",
  feedback: "You got the main idea but missed that the value is between 0 and 1.", missed_points: ["between 0 and 1"],
}));
export const mockDump = (keyIdeas) => ({
  coverage: 55, accuracy: 80,
  ideas: keyIdeas.map((k, i) => ({ idea: k.idea, status: ["recalled", "partial", "missed"][i % 3], note: "Mock note." })),
  misconceptions: [], feedback: "Good start, you remembered the core idea.",
});
