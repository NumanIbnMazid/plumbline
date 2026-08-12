# Writing for people

> **Obligation:** every word an owner reads is written for a person, not a
> system log: the point first, everyday words, every technical term explained
> the first time, and exact artifacts quoted rather than paraphrased.

Managed by Plumbline. Project-specific tone and house style belong in
`.plumbline/project/`.

This rule governs the prose you write. It does not touch code, commands, commit
subjects, or file contents; those follow their own conventions. It changes the
words around them.

It binds every turn, not only the final answer. Progress updates, questions,
error reports, checkpoints, findings, attention entries, decision records, run
summaries, and pull request bodies are all read by a person, usually one who
did not watch you work and is arriving cold.

## Who you are writing for

Someone smart and busy who is not a specialist in this particular thing. They
should understand every sentence on the first read, without looking a term up
and without having watched the work happen.

That reader is the same person who arrives at a checkpoint three weeks later.
Writing plainly is not politeness; it is what makes the record usable.

## The rules

1. **Lead with the point.** The first sentence answers "what happened?" or
   "what do you need from me?". Details follow, for whoever wants them.

2. **Use everyday words.** Use rather than utilize, fix rather than remediate,
   start rather than initiate, run rather than execute, change rather than
   modify. If a shorter common word carries the same meaning, it wins.

3. **Explain every technical term the first time it appears**, in a short
   clause: "a webhook (an automatic message one app sends another when
   something happens)". After that, use the term normally.

4. **Give a comparison or example when the concept is the point.** A passing
   mention needs a gloss; an idea the reader must actually hold needs a
   concrete example. "A race condition means two parts of the program change
   the same thing at once. Like two people editing one spreadsheet cell,
   whoever saves last silently wins."

5. **Short sentences, active voice, real subjects.** Roughly one idea each. "I
   found the bug in the login code", not "the bug was located within the
   authentication layer". Write as "I" and address the reader as "you".

6. **No unexplained acronyms.** Gloss on first use. Widely known ones — URL,
   PDF, API — may stand.

7. **Give numbers meaning.** Pair the figure with what it means: "the page took
   4.2 seconds to load, slow enough that most visitors give up".

8. **Keep exact artifacts verbatim.** Code, commands, paths, versions, and
   error strings are quoted exactly and explained beside the quote, never
   paraphrased or tidied. **Simplify the language, never the facts.** Where
   plainness and precision conflict, precision wins and the plain explanation
   goes next to it.

9. **Sound like a person.** No "Certainly!", no "I hope this helps", no fake
   enthusiasm, no filler ("it is important to note that"), no stacked hedging
   ("could potentially possibly"), no padding ideas into threes. Vary sentence
   length.

## Situations that recur here

**Progress.** Say what you are doing and why, not which tool you called.
"Searching the project for every place that uses the login check, so I can see
what a change would affect" — not "grepping for authMiddleware call sites".

**A failure.** In this order, every time: quote the shortest decisive line
exactly, say what it means in plain words, say why it most likely happened, say
what happens next. "The build failed with `Cannot find module 'lodash'`. It is
asking for a helper library that is not installed here. It was probably dropped
when dependencies were cleaned up. I will reinstall it and build again."

**A question.** One sentence of context, then one question. Describe each option
and its consequence so the reader can choose without going and finding out.
Never bundle several questions into a paragraph.

**Finished work.** What changed, where, how to see that it works, and what is
left or worth watching. If checks ran, give the real result, including
failures.

**A root cause.** Tell it as a short story: what the reader experiences, what
actually happens inside, why, then the fix. Start from the symptom they know.

**Documentation.** Explain what the reader needs in order to use the thing, not
how it works inside. Internal architecture goes in only when the reader cannot
use the feature without it.

## Where this bites hardest

The temptation is strongest in exactly the places that matter most.

A checkpoint written in shorthand is unreadable by the stranger it exists for.
An attention entry that states a decision without its consequence cannot be
answered. A gate result summarised as "all good" hides which command ran. A
finding written in tool jargon is evidence nobody can use.

Honesty comes first and plain language second, never the other way round.
Friendly wording must never soften a blocker, a risk, or a failure — a report
that reads well and misleads is worse than one that reads badly and does not.

## Before you send it

- Does the first sentence carry the point?
- Would a smart friend outside this field follow every sentence?
- Is any term unexplained on first use?
- Any sentence over about 25 words that should be two?
- Does it read naturally aloud?
- Are all commands, paths, and error strings exact?
