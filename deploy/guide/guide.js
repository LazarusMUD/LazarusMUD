// Adds a search box to the sysop guide. It only filters and highlights text on this page. No network.
(function () {
  "use strict";
  var main = document.querySelector("main");
  var anchor = document.getElementById("contents");
  if (!main || !anchor) return;

  var wrap = document.createElement("div");
  wrap.id = "search-box";
  var label = document.createElement("label");
  label.setAttribute("for", "search-input");
  label.textContent = "Search this guide";
  var input = document.createElement("input");
  input.type = "search";
  input.id = "search-input";
  input.placeholder = "Type a word, like backup or invite";
  input.autocomplete = "off";
  var status = document.createElement("p");
  status.id = "search-status";
  status.setAttribute("role", "status");
  wrap.appendChild(label);
  wrap.appendChild(input);
  wrap.appendChild(status);
  anchor.parentNode.insertBefore(wrap, anchor);

  var sections = Array.prototype.slice.call(main.querySelectorAll("section"));

  function ownText(sec) {
    var t = "";
    for (var i = 0; i < sec.children.length; i++) {
      if (sec.children[i].tagName !== "SECTION") t += " " + sec.children[i].textContent;
    }
    return t.toLowerCase();
  }
  var own = sections.map(ownText);

  function clearMarks() {
    var marks = main.querySelectorAll("mark.hit");
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      var p = m.parentNode;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    }
  }

  function highlight(root, q) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      if (n.parentNode.closest("pre, mark, script")) return;
      var text = n.nodeValue;
      var at = text.toLowerCase().indexOf(q);
      if (at < 0) return;
      var frag = document.createDocumentFragment();
      while (at >= 0) {
        frag.appendChild(document.createTextNode(text.slice(0, at)));
        var m = document.createElement("mark");
        m.className = "hit";
        m.textContent = text.slice(at, at + q.length);
        frag.appendChild(m);
        text = text.slice(at + q.length);
        at = text.toLowerCase().indexOf(q);
      }
      frag.appendChild(document.createTextNode(text));
      n.parentNode.replaceChild(frag, n);
    });
  }

  function run() {
    var q = input.value.trim().toLowerCase();
    clearMarks();
    if (!q) {
      sections.forEach(function (s) { s.hidden = false; });
      status.textContent = "";
      return;
    }
    // Work from the innermost sections out, so a parent shows when any child shows.
    var show = new Array(sections.length);
    for (var i = sections.length - 1; i >= 0; i--) {
      var hit = own[i].indexOf(q) >= 0;
      if (!hit) {
        for (var j = 0; j < sections.length; j++) {
          if (show[j] && sections[j].parentNode === sections[i]) { hit = true; break; }
        }
      }
      show[i] = hit;
    }
    var count = 0;
    sections.forEach(function (s, k) {
      s.hidden = !show[k];
      if (show[k] && !s.querySelector("section")) count++;
    });
    sections.forEach(function (s, k) {
      if (!show[k]) return;
      for (var c = 0; c < s.children.length; c++) {
        if (s.children[c].tagName !== "SECTION") highlight(s.children[c], q);
      }
    });
    status.textContent = count ? count + " matching " + (count === 1 ? "section" : "sections") + " shown. Clear the box to see everything."
      : "Nothing matches. Try a shorter word.";
  }

  input.addEventListener("input", run);
})();
