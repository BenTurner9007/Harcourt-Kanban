# Lunchbox

A personal phone app for planning packed lunches and getting a handle on snacking.
It installs to your home screen (a PWA on GitHub Pages) and syncs through Supabase.

> This is habit tracking, not medical advice. For calorie targets see the
> [NHS weight loss plan](https://www.nhs.uk/better-health/lose-weight/) or your GP.

**App:** https://benturner9007.github.io/Harcourt-Kanban/

## What it does

### 🍱 Lunches
- Plan Monday to Friday (set `INCLUDE_WEEKENDS: true` in `config.js` for every day).
- Tap a day to pick a recipe, or choose Leftovers, Buying lunch, Eating out or No lunch needed.
- **Copy last week** fills an empty week in one tap.
- **Prep list** shows how many batches to cook on Sunday, plus spare portions.
- **Fridge warning** flags any lunch that would be past its fridge life, and says whether to freeze it or make a fresh batch.
- Tick ✓ when you've eaten your packed lunch.

### 🍎 Snacks
- The big **I want a snack** button runs a short check-in:
  1. What's going on? (hungry, bored, stressed, tired, habit, saw something, not sure)
  2. If it isn't hunger: drink some water, try a suggestion, and wait 10 minutes. The timer keeps running if you leave the app.
  3. Then: it passed 🎉, a planned snack, or something else. Every outcome is fine, and it's all logged without guilt.
- **Planned snacks**: your own list of go-to snacks.
- **What I've noticed**: after 5 check-ins it shows your main trigger, your busiest time, and how often cravings pass.
- No streaks to break. It counts wins only.

### 🛒 Shop
- Builds itself from the week's planned lunches, in whole batches (matching the prep list).
- Adds up shared ingredients (1 pepper + 2 peppers = 3 peppers) and shows which recipe each is for.
- Oils, spices and sauces go in a separate "Check the cupboard" group.
- Tick things off as you shop. Ticks are saved on that phone, per week.
- Add extras (milk, bread), and **Share or copy** the list to send it anywhere.

### 💡 Craving tips
- A new tip on the Snacks tab each day, with "Another tip" and "See all tips".
- During a check-in you get ideas that match how you're feeling, with an "Another idea" button.
- Edit any tip in `tips.js`.

### 📖 Recipes
- Grouped by time to make (15 min or less first). Tap one to open it, and use − / + to scale the ingredients to any number of portions.
- Name, portions, time, fridge life, freezes, cool-bag friendly (for site days), ingredients and method.
- Six starter batch-cook lunches you can add with one tap (edit them in `recipes.js`).

## Setup
- Supabase tables are in `supabase/schema.sql`. Each row belongs to one login and nobody else can see it.
- `config.js` holds the Supabase URL and the **publishable** key. Never put a secret or service_role key here.
- After changing files, bump `?v=` in `index.html` and `CACHE` in `sw.js`.

## The old house board
The previous house-jobs Kanban is saved on the `house-board` branch.
Its tables (`cards`, `members`) are still in Supabase, untouched. Its setup SQL is `supabase/house-board-schema.sql`.
