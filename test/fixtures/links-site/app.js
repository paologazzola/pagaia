// Draws a menu entry in JavaScript, as the home page of the real site does.
const li = document.createElement('li')
const a = document.createElement('a')
a.href = "/js-page/"
a.textContent = 'Drawn by script'
li.append(a)
document.getElementById('menu').append(li)
// A route that only this script knows and that does not exist: the static check cannot tell
// it from a decoy, the browser sees the link in the DOM.
const gone = document.createElement('li')
const ga = document.createElement('a')
ga.href = "/js-gone/"
ga.textContent = 'Gone'
gone.append(ga)
document.getElementById('menu').append(gone)
