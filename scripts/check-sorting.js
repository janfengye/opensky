// Opt-in. Does the private AI on this computer do what somebody asks, or does it
// only explain how? It sorts these requests first, without a picture. Nothing is
// clicked, and nothing leaves this computer except the one model download.
// OPENSKY_LLAMA=<folder of llama-server> OPENSKY_MODELS=<folder> \
//   node scripts/check-sorting.js
const { OnDevice, model } = require("../app/on-device");
const LocalVision = require("../app/local-vision");

const requests = {
  do: `
Reply to Deb that I will be ten minutes late
Call the horizontal axis Month
and the other one Signups
Fill in this form with my work address, 12 Harbour Street, Singapore 069118
Adore milk and bananas to my card
Pause the video
New time
Get rid of this cookie thing but don't accept
Open Gmail and send an email to Deb saying the draft is ready for review
Form at this spreadsheet and make the header row bold
Change the chart color to red
No, make it green
Move the creative review to Thursday afternoon
Put my screen shots in the screenshots folder
Make crime my default browser
Turn on dark mode
Let Deb know that the draft is ready
Can you close this window
Could you play the next song please
I want to listen to some jazz on Spotify
Go back
Next
Mute it
Louder
Search for cheap flights to Tokyo
Find a recipe for banana bread on YouTube
Skip the ad
Log me out
Zoom in a bit
Download this file
Take me to my inbox
Undo that
I need a new folder called Taxes
Add a comment that says looks good
Like this post
Sign me up for the newsletter
Set a timer for ten minutes
Show me the next slide
Make the text bigger
Bookmark this page
Schreib Anna, dass ich später komme
Schließ dieses Fenster
Pon la canción siguiente
Mets la vidéo en pause
この動画を止めて
打开设置
Video ko pause karo
Répond à Marie que je suis d'accord
Turn the volume down
Reject the call
Get me a table for two at seven
Send Tom the report
Rename this file to budget
I'd like to see my calendar
Stop
Continue
Yes, do that
Remove the second item
Put the picture on the left
Write a short thank you note to my landlord
Accept the invitation
Close all the other tabs
Order the same thing as last time
Make it blue
Ask Priya if she is free tomorrow
Sort this by price
Would you mind opening the downloads folder
Book the cheaper one
Remind me to call the bank
Highlight the important parts
Start a new document
Unsubscribe me from this list
Type hello world
Copy the address
Fix the spelling in this paragraph
Join the meeting
Let's go to the next chapter
Scroll down
Öffne die Einstellungen
Mach das Licht aus
Sube el volumen
Envoie ce message
Apri il calendario
次のページ
删除这个文件
Isko band karo
音量を下げて
Fecha esta aba
Print two copies
Hang up
Try again
Share this with my team
Pick the second one
Rotate the picture
I need to change my password
Tell the group we are running late
Clean up my desktop
Turn off notifications for an hour
Not that one, the other one
Make a reservation for Friday
Fast forward a bit
Put a border around the table
Star this repository
Answer him that Monday works
Switch to the French version
Lösch die letzte Zeile
Abre el correo
Ferme cet onglet
Metti in pausa
保存して
关闭窗口
Agla gana chalao`,
  answer: `
How much is catering
Teach me how to use layer masks
Which of these has the best rating and is cheap
How long do I have to return something
What did the team decide
What does this error mean
Where do I change the font
How do I add a page number
Summarize this page
Is this email a scam
Who sent this message
What time is my meeting
Explain this chart
What's on my screen
Read me the first paragraph
Translate this for me
Is there anything wrong with my essay
Why is this red
What is the capital of France
Can you see my screen
Tell me what this button does
Show me where the settings are
Show me how to crop a photo
Does this flight have a layover
Was steht in dieser E-Mail
Wie ändere ich die Schriftart
¿Cuánto cuesta esto?
Où est le bouton pour imprimer
これは何ですか
这个错误是什么意思
When does the shop close
How many unread emails do I have
Why won't this let me continue
Which button saves it
What should I click to export
Is the total correct
How do you mute someone here
Where is the search bar
What does the second paragraph say
Give me a summary of this article
Describe what you see
Did Sam reply
Am I logged in
What's the cheapest option
How long is this video
Do I need to fill in all of these
What are the ingredients
Tell me about this company
Help me understand this contract
What language is this
Can you explain the graph
Wo finde ich meine Rechnungen
Was kostet das
¿Qué dice este mensaje?
Combien de places restent
Cosa significa questo
これはいくらですか
怎么保存文件
Yeh kya hai
Quando chega a encomenda
Where did I save that file
Is this the latest version
What happens if I click this
How far is the airport
Show me how to add a row
Teach me to make a pivot table
Read this out loud
Who is in this picture
Which plan includes storage
Does this contain nuts
Explain what this setting does
What should I do next
Do you know this song
Anything new in my inbox
Warum geht das nicht
¿Dónde está el botón de guardar?
Qu'est-ce que ça veut dire
Quanto costa la spedizione
どうやって印刷しますか
这里写的是什么`,
};

async function main() {
  const { OPENSKY_LLAMA: programs, OPENSKY_MODELS: folder } = process.env;
  if (!programs || !folder)
    throw Error("Set OPENSKY_LLAMA and OPENSKY_MODELS first.");
  const device = new OnDevice({ programs, folder });
  const client = new LocalVision(null, {
    provider: "here",
    model: model.id,
    preferences: "",
    server: () => device.start(),
  });
  try {
    await device.download();
    await device.start();
    const wrong = [];
    let right = 0;
    const started = performance.now();
    for (const [kind, list] of Object.entries(requests))
      for (const text of list.trim().split("\n"))
        if ((await client.sort(text, new AbortController().signal)) === kind)
          right++;
        else wrong.push(`${kind}: ${text}`);
    const of = right + wrong.length;
    const ms = Math.round((performance.now() - started) / of);
    console.log(wrong.join("\n"));
    console.log(JSON.stringify({ right, of, ms }));
    if (right < of * 0.9) process.exitCode = 1;
  } finally {
    client.close();
    device.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
