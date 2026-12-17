# Thank you everyone! And let me share where I want to take Opensky

Hi everyone, Saad here.

First of all, thank you. I put Opensky out only a few days ago and I really didn't expect this. People I have never met are testing it on machines I don't own, finding bugs I would never have found myself, fixing translations and sending me code. I'm reading a lot more than I'm able to reply to, so if I haven't replied to you yet, I'm sorry. I do appreciate it.

While going through everything, I noticed that several of you want to take the product in different directions. Some of the ideas are really good! But some of them move away from what Opensky is, and I think that's my fault, because I never properly explained it. So let me do that now.

## So what is Opensky?

Opensky is a free, open-source alternative to OpenAI's Skydive. I love the idea of Skydive. You talk to your computer and it just does the work. But there are a few things I wanted to do differently.

**Your voice should stay with you.** I don't like the idea of sending my voice to any lab, whatever they do or don't do with it. So on Mac and Windows we use Whisper, which runs on your own computer and turns your speech into text there. This also makes simple things really fast. When I say "scroll down" on my Mac, the page moves in under 300 ms, because nothing has to go to an AI at all. (If you pick a live model like Gemini Live, then your voice does go to that company, because that's how those models work. And on Linux you still have to add Whisper yourself for now. You can always check who hears you in Settings → Voice.)

**You should decide who gets to see your screen.** Skydive uses GPT-6.1 Terra. If you have a ChatGPT subscription, you can use Terra in Opensky too, if your plan has it. But maybe you prefer DeepSeek V4.1 Flash, or Claude, or Gemini. That's fine, just plug in your own key from DeepSeek, OpenRouter or Vercel. And if you don't want anything to leave your computer, you can run Qwen locally. We built a completely new onboarding which sets that up for you on Mac and Windows, so you don't need to touch the terminal.

**It should work for everyone.** Right now Skydive is only on Mac, and you need a Pro or Business Premium plan. If you're on Pro in the EU, the UK or Switzerland, you can't use it yet. There's nothing for Windows so far (they say it's coming) and I haven't seen anything about Linux. Opensky already runs on all three.

## Can we be as fast as Skydive?

Not today, and I want to be upfront about it. Skydive watches a live video of your screen, so the model sees things as they happen. Opensky, like most of the open-source versions I've seen, sends screenshots. That's a big technical difference and we can't just code our way around it.

We have done some engineering to get closer. Within a single request, Opensky takes a new screenshot after each set of actions and sends it back to the model, so it can keep looking and keep working. It's a bit like a very slow video, but it's still not the same thing.

On the very first day I also added Gemini Live, and for me that's the closest you can get to the Skydive feeling. But it can get expensive if you leave it on, so I understand that many of you won't be using it.

So until there's a good open model that can do what Skydive's model does, I don't think we should be chasing speed. I think we should make Opensky stable first. Anyone should be able to download it, install it and straight away start using it. My parents should be able to use it. Once we're there, we can add new features and make it even cooler than Skydive.

## Why does this matter so much to me?

Because let's face it, this is not the first time OpenAI has launched a cool product. Remember Sora? Remember Atlas? I thought both were good products, but they didn't fit OpenAI's plans anymore, so they shut them down. If the same thing happens to Skydive, I want there to be a good open solution that people can still use, in their own language, anywhere in the world.

## Now, why am I sharing this big rant?

Because to build a solid product we need a team, and right now everyone here is a volunteer, including me. When someone opens a pull request, I have to go through it properly, because this app can click and type on your computer. I can't cut corners on that. Most of us are building with AI now (me too!) and it's very easy to produce a lot of code very quickly. Checking it is the slow part, and some of what comes in still needs quite a bit of work before I can safely merge it.

I've also seen what is happening to other projects like ours. They have hundreds and hundreds of open PRs and issues, and I honestly don't know how anyone can keep up with that. I don't want that to happen to us.

But what I really appreciate about this community is how good you are at finding bugs. Some of you don't just report a problem, you tell me exactly why it happens and how to fix it. That's gold.

So here's what I suggest. **From now until 31 December 2026, let's focus on fixing bugs and not on adding new features.**

- **If you find a bug,** please open an issue. Tell me which system you're on, which version you have and what you did just before it happened. If you already know how to fix it, explain that too.
- **If you want a new feature,** please open an issue and explain it well. What are you trying to do, and why is it hard today? Then let me build it for you, so that everything fits together.
- **If you already sent a pull request,** thank you, and please don't feel bad if I close it. I'll look at the bug fixes first. Sometimes I may write the fix myself based on your idea, and I'll credit you when I do.

I believe we'll get to a stable version much quicker this way.

## One more thing: I need some testers!

Some of you already know that I have another open-source project called [MonstarX Studio](https://github.com/saadkamal/monstarx-studio). It's a free app for Mac and Windows that makes it really easy to run AI models on your own computer. You pick a model from the list, it tells you whether it fits in your computer's memory, you download it and you start chatting. No terminal. It's also on the Mac App Store and the Microsoft Store.

The part I'm most excited about is called Memory Saver. Big models normally need a lot of memory. Qwen4 35B, for example, takes around 34 GB when it's fully loaded, so most laptops can't run it. With Memory Saver I got the same model running in about 10 GB, and even in 5 GB, and it got about the same number of answers right in my tests. The catch is that you wait a few seconds longer for the reply to start, and you need about 19 GB of free disk space on top of the model. For now it only works with this one model, and only on Macs with Apple silicon.

I've mostly tested it on my own Mac, which has 48 GB of memory, so I'd really love to know how it works on yours. If you have a Mac with 16 GB or 24 GB, or a Windows PC with any kind of graphics card, please give it a try and [tell me what happened](https://github.com/saadkamal/monstarx-studio/issues). Even "it didn't work" helps me a lot.

## What's next?

Next year I'll set up a Discord server. If you're interested in helping, please join us there. I'd love to bring some of you into a core team, so we can turn this into a successful open-source project together.

And one last thing. We're not here to chase GitHub stars. Stars are nice, but they're not how I measure success. I would much rather have a lot of happy users who can actually use Opensky and get some benefit from it every day.

I believe in this project and I'm going to keep supporting it until we get there.

Thank you again, all of you.

Saad

---

Want to reply? [Join the discussion](https://github.com/saadkamal/opensky/discussions/296).
