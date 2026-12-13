import { between, pick, rand, weighted } from "./rng.js";

type Nation = { n: string; w: number; dial: string; pass: string; pay: string; m: string; f: string; s: string; fs?: string; home: string[]; streets: string; order?: "num-first" };
// m/f/s = first names and surnames; fs = female surnames, same order as s, where the language changes them.
const N: Nation[] = [
  { n: "German", w: 19, dial: "+49 151 000", pass: "LDDLDDLDD", pay: "EUR", m: "Lukas Jonas Felix Maximilian Stefan Thomas Andreas Markus Jürgen Florian Tobias Sebastian Matthias Uwe", f: "Anna Lena Katharina Sabine Claudia Julia Laura Petra Heike Franziska Monika Johanna Nina Birgit", s: "Müller Schneider Fischer Weber Wagner Becker Hoffmann Schäfer Koch Bauer Richter Klein Wolf Neumann Zimmermann Krüger Hartmann Lange Vogel Brandt", home: ["Munich", "Hamburg", "Cologne", "Leipzig", "Stuttgart", "Dresden"], streets: "Lindenstraße Bahnhofstraße Gartenweg Schillerstraße Bergstraße Mozartstraße" },
  { n: "British", w: 14, dial: "+44 7700 900", pass: "DDDDDDDDD", pay: "GBP", m: "Oliver James Harry George Daniel Matthew Andrew Simon Craig Stuart Callum Nigel Lewis Gareth", f: "Emily Charlotte Sophie Olivia Rebecca Hannah Gemma Louise Claire Victoria Lucy Alison Megan Joanne", s: "Smith Harrison Clarke Walker Thompson Bennett Foster Hughes Marshall Whitfield Dawson Fletcher Hargreaves Ellis Barker Pearson Holloway Lambert", home: ["Manchester", "Leeds", "Bristol", "Birmingham", "Edinburgh", "Cardiff"], streets: "High|Street Church|Lane Victoria|Road Park|Avenue Mill|Lane Station|Road", order: "num-first" },
  { n: "Italian", w: 10, dial: "+39 320 000", pass: "LLDDDDDDD", pay: "EUR", m: "Marco Luca Alessandro Matteo Giovanni Andrea Davide Stefano Roberto Paolo Simone Fabio", f: "Giulia Francesca Chiara Valentina Martina Elisa Paola Silvia Federica Alessia Laura Ilaria", s: "Rossi Russo Ferrari Esposito Bianchi Romano Colombo Ricci Marino Greco Bruno Gallo Conti Costa Giordano Mancini", home: ["Milan", "Rome", "Turin", "Bologna", "Verona", "Naples"], streets: "Via|Garibaldi Via|Verdi Via|Dante Corso|Italia Via|Mazzini" },
  { n: "Russian", w: 11, dial: "+7 900 000", pass: "DDDDDDDDD", pay: "EUR", m: "Dmitry Alexey Sergey Ivan Nikolai Andrey Mikhail Pavel Maxim Igor Vladimir Roman", f: "Anastasia Ekaterina Olga Natalia Irina Svetlana Maria Elena Tatiana Yulia Ksenia Daria", s: "Ivanov Smirnov Kuznetsov Popov Volkov Sokolov Lebedev Morozov Novikov Pavlov Fedorov Egorov Orlov Zaitsev", fs: "Ivanova Smirnova Kuznetsova Popova Volkova Sokolova Lebedeva Morozova Novikova Pavlova Fedorova Egorova Orlova Zaitseva", home: ["Moscow", "Saint Petersburg", "Kazan", "Yekaterinburg", "Samara"], streets: "Ulitsa|Lenina Ulitsa|Mira Ulitsa|Pushkina Ulitsa|Gagarina" },
  { n: "Polish", w: 9, dial: "+48 500 000", pass: "LLDDDDDDD", pay: "EUR", m: "Piotr Krzysztof Tomasz Michał Paweł Marcin Jakub Wojciech Łukasz Grzegorz Adam Bartosz", f: "Katarzyna Agnieszka Magdalena Joanna Ewa Monika Aleksandra Natalia Karolina Dorota Zofia Marta", s: "Kowalski Wiśniewski Nowak Wójcik Kamiński Lewandowski Zieliński Szymański Dąbrowski Mazur Krawczyk Piotrowski", fs: "Kowalska Wiśniewska Nowak Wójcik Kamińska Lewandowska Zielińska Szymańska Dąbrowska Mazur Krawczyk Piotrowska", home: ["Warsaw", "Kraków", "Wrocław", "Poznań", "Gdańsk"], streets: "ul.|Długa ul.|Polna ul.|Leśna ul.|Słoneczna" },
  { n: "Czech", w: 6, dial: "+420 601 000", pass: "DDDDDDDD", pay: "EUR", m: "Jan Petr Tomáš Martin Jakub Ondřej David Lukáš Pavel Michal", f: "Tereza Jana Lucie Petra Kateřina Veronika Markéta Eva Hana Barbora", s: "Novák Svoboda Dvořák Černý Procházka Kučera Veselý Horák Němec Pokorný", fs: "Nováková Svobodová Dvořáková Černá Procházková Kučerová Veselá Horáková Němcová Pokorná", home: ["Prague", "Brno", "Ostrava", "Plzeň"], streets: "Hlavní Školní Zahradní Nádražní" },
  { n: "Dutch", w: 5, dial: "+31 6 0000 ", pass: "LLLDDDDDD", pay: "EUR", m: "Daan Sem Bram Jeroen Pieter Willem Thijs Ruben Sander Maarten", f: "Sanne Lotte Anouk Femke Marieke Eva Iris Saskia Fleur Ingrid", s: "de|Vries van|Dijk Bakker Visser Smit Meijer de|Boer Mulder van|den|Berg Hendriks Vermeulen Jansen", home: ["Amsterdam", "Utrecht", "Rotterdam", "Eindhoven"], streets: "Dorpsstraat Molenweg Kerkstraat Parklaan" },
  { n: "French", w: 5, dial: "+33 6 39 98 ", pass: "DDLLDDDDD", pay: "EUR", m: "Antoine Julien Nicolas Pierre Mathieu Olivier Hugo Laurent Vincent Sébastien", f: "Camille Léa Manon Élodie Aurélie Claire Isabelle Nathalie Chloé Margaux", s: "Martin Bernard Dubois Laurent Lefebvre Moreau Girard Roux Fournier Mercier Blanchard Garnier", home: ["Lyon", "Paris", "Lille", "Nantes", "Toulouse"], streets: "Rue|Victor|Hugo Rue|des|Lilas Avenue|Jean|Jaurès Rue|de|la|Gare" },
  { n: "Belgian", w: 4, dial: "+32 470 00 ", pass: "LLDDDDDD", pay: "EUR", m: "Wout Arne Maxime Koen Dries Thibault Bart Filip", f: "Lore Elise Charlotte An Hilde Amélie Lien Katrien", s: "Peeters Janssens Maes Jacobs Mertens Willems Claes Goossens Lambert Dupont", home: ["Antwerp", "Ghent", "Brussels", "Leuven"], streets: "Stationsstraat Kerkstraat Nieuwstraat Molenstraat" },
  { n: "Swiss", w: 4, dial: "+41 79 000 ", pass: "LDDDDDDD", pay: "EUR", m: "Reto Urs Marcel Beat Pascal Fabian Yannick Adrian", f: "Nadia Corinne Simone Regula Martina Céline Andrea Vreni", s: "Meier Keller Baumann Frei Huber Gerber Brunner Steiner Widmer Graf", home: ["Zurich", "Bern", "Basel", "Geneva"], streets: "Seestrasse Dorfstrasse Bergstrasse Schulstrasse" },
  { n: "Austrian", w: 3, dial: "+43 660 000", pass: "LDDDDDDD", pay: "EUR", m: "Christoph Wolfgang Manuel Gerhard Dominik Philipp", f: "Elisabeth Verena Theresa Carina Magdalena Doris", s: "Gruber Hofer Pichler Berger Eder Moser Leitner Auer Wallner", home: ["Vienna", "Graz", "Linz", "Salzburg"], streets: "Hauptstraße Feldgasse Wiener|Straße Schulgasse" },
  { n: "Ukrainian", w: 4, dial: "+380 50 000 ", pass: "LLDDDDDD", pay: "EUR", m: "Oleksandr Andriy Bohdan Taras Yuriy Vasyl Denys", f: "Oksana Iryna Olena Kateryna Yuliia Sofiia Larysa", s: "Shevchenko Kovalenko Bondarenko Tkachenko Kravchenko Oliynyk Melnyk Lysenko", home: ["Kyiv", "Lviv", "Odesa", "Dnipro"], streets: "Shevchenka|St. Franka|St. Sadova|St." },
  { n: "Hungarian", w: 3, dial: "+36 30 000 ", pass: "LLDDDDDD", pay: "EUR", m: "László Gábor Zoltán Péter Balázs Attila", f: "Katalin Zsófia Eszter Réka Judit Anikó", s: "Nagy Kovács Tóth Szabó Horváth Varga Kiss Molnár", home: ["Budapest", "Debrecen", "Szeged"], streets: "Kossuth|utca Petőfi|utca Rákóczi|út" },
  { n: "Romanian", w: 3, dial: "+40 740 000 ", pass: "DDDDDDDDD", pay: "EUR", m: "Andrei Mihai Alexandru Cristian Bogdan Radu", f: "Ioana Andreea Elena Raluca Mihaela Simona", s: "Popescu Ionescu Dumitru Stan Georgescu Marin Constantin Munteanu", home: ["Bucharest", "Cluj-Napoca", "Timișoara"], streets: "Strada|Unirii Strada|Florilor Strada|Libertății" },
  { n: "Slovak", w: 2, dial: "+421 905 000 ", pass: "LLDDDDDDD", pay: "EUR", m: "Marek Peter Juraj Matúš Róbert", f: "Zuzana Lenka Mária Ivana Katarína", s: "Horváth Kováč Varga Baláž Molnár", fs: "Horváthová Kováčová Vargová Balážová Molnárová", home: ["Bratislava", "Košice", "Žilina"], streets: "Hlavná Školská Záhradná" },
  { n: "Serbian", w: 2, dial: "+381 60 000 ", pass: "DDDDDDDDD", pay: "EUR", m: "Nikola Marko Stefan Miloš Vladimir", f: "Jelena Milica Ana Jovana Dragana", s: "Jovanović Petrović Nikolić Marković Ilić Pavlović", home: ["Belgrade", "Novi Sad", "Niš"], streets: "Kneza|Miloša Svetosavska Cara|Dušana" },
  { n: "Swedish", w: 2, dial: "+46 70 174 06 ", pass: "DDDDDDDD", pay: "EUR", m: "Erik Oscar Johan Anders Gustav", f: "Astrid Elsa Maja Karin Linnea", s: "Andersson Johansson Lindqvist Nilsson Bergström Ekström", home: ["Stockholm", "Gothenburg", "Malmö"], streets: "Storgatan Kungsgatan Skolgatan" },
  { n: "Danish", w: 2, dial: "+45 20 00 ", pass: "DDDDDDDDD", pay: "EUR", m: "Mikkel Rasmus Søren Frederik Anders", f: "Freja Mette Ida Camilla Signe", s: "Nielsen Jensen Hansen Pedersen Kristensen Mortensen", home: ["Copenhagen", "Aarhus", "Odense"], streets: "Vestergade Nørregade Skovvej" },
  { n: "Norwegian", w: 2, dial: "+47 400 00 ", pass: "LLLDDDDDD", pay: "EUR", m: "Henrik Magnus Sindre Lars Øyvind", f: "Ingrid Silje Marte Kari Nora", s: "Hansen Olsen Larsen Haugen Solberg Bakken", home: ["Oslo", "Bergen", "Trondheim"], streets: "Storgata Skoleveien Kirkegata" },
  { n: "Spanish", w: 2, dial: "+34 600 000 ", pass: "LLLDDDDDD", pay: "EUR", m: "Alejandro Javier Carlos Pablo Sergio", f: "Lucía Marta Carmen Elena Cristina", s: "García|López Fernández|Ruiz Martínez|Sanz Romero|Gil Navarro|Torres", home: ["Madrid", "Barcelona", "Valencia"], streets: "Calle|Mayor Calle|del|Sol Avenida|Constitución" },
  { n: "American", w: 2, dial: "+1 555 01", pass: "LDDDDDDDD", pay: "USD", m: "Michael Christopher Ryan Tyler Kevin", f: "Jessica Ashley Megan Lauren Nicole", s: "Johnson Miller Anderson Peterson Sullivan Reynolds", home: ["Austin, TX", "Denver, CO", "Boston, MA"], streets: "Oak|Street Maple|Avenue Cedar|Drive", order: "num-first" },
  { n: "Kazakh", w: 2, dial: "+7 701 000 ", pass: "LDDDDDDDD", pay: "USD", m: "Nurlan Daniyar Timur Arman", f: "Aigerim Dinara Madina Saule", s: "Akhmetov Suleimenov Omarov Nurpeisov", fs: "Akhmetova Suleimenova Omarova Nurpeisova", home: ["Almaty", "Astana"], streets: "Abay|Ave Dostyk|Ave" },
  { n: "Saudi", w: 3, dial: "+966 50 000 ", pass: "LDDDDDDDD", pay: "USD", m: "Abdullah Fahad Faisal Khalid Turki", f: "Noura Reem Lama Haya Sarah", s: "Al-Qahtani Al-Otaibi Al-Harbi Al-Ghamdi Al-Shehri", home: ["Riyadh", "Jeddah", "Dammam"], streets: "King|Fahd|Road Olaya|Street Tahlia|Street" },
  { n: "Kuwaiti", w: 2, dial: "+965 5000 ", pass: "LDDDDDDDD", pay: "USD", m: "Nasser Bader Yousef Mubarak", f: "Dalal Shaikha Hessa Fatma", s: "Al-Mutairi Al-Rashidi Al-Ajmi Al-Enezi", home: ["Kuwait City", "Salmiya"], streets: "Salem|Al-Mubarak|St Gulf|Road" },
  { n: "Jordanian", w: 2, dial: "+962 79 000 ", pass: "LDDDDDD", pay: "USD", m: "Zaid Laith Hamzeh Rami", f: "Rania Dana Lina Hala", s: "Haddad Khoury Nasser Obeidat Majali", home: ["Amman", "Irbid"], streets: "Rainbow|Street Mecca|Street" },
  { n: "Lithuanian", w: 2, dial: "+370 600 00 ", pass: "DDDDDDDD", pay: "EUR", m: "Mantas Tomas Andrius Darius", f: "Eglė Rasa Ieva Gintarė", s: "Kazlauskas Petrauskas Jankauskas Stankevičius", fs: "Kazlauskienė Petrauskaitė Jankauskienė Stankevičiūtė", home: ["Vilnius", "Kaunas"], streets: "Gedimino|pr. Vilniaus|g." },
  { n: "Irish", w: 2, dial: "+353 85 000 ", pass: "LLDDDDDDD", pay: "EUR", m: "Conor Sean Cian Declan Padraig", f: "Aoife Niamh Ciara Sinead Orla", s: "Murphy Kelly O'Brien Byrne Doyle Gallagher", home: ["Dublin", "Cork", "Galway"], streets: "Main|Street Church|Road Grange|Road", order: "num-first" },
  { n: "Turkish", w: 1, dial: "+90 530 000 ", pass: "LDDDDDDDD", pay: "EUR", m: "Emre Murat Kerem Serkan", f: "Elif Zeynep Merve Ayşe", s: "Yılmaz Demir Kaya Çelik Aydın", home: ["Istanbul", "Izmir", "Ankara"], streets: "Atatürk|Caddesi Cumhuriyet|Caddesi" },
];

const list = (s: string) => s.split(" ").map((x) => x.replaceAll("|", " "));
const used = new Set<string>();
const usedPass = new Set<string>();
const ascii = (s: string) => s.replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[øØ]/g, "o").replace(/ı/g, "i").replace(/đ/g, "d").normalize("NFD").replace(/[^A-Za-z]/g, "").toLowerCase();

export type Person = { name: string; birthdate: string; nationality: string; gender: "male" | "female"; passport: string; phone: string; alt?: string; email: string; address: string; pay: string; age: number; companion: { name: string; phone: string; rel: string } | null };

const phone = (nation: Nation) => nation.n === "British" ? `${nation.dial}${String(between(0, 999)).padStart(3, "0")}` : nation.n === "American" ? `${nation.dial}${String(between(0, 99)).padStart(2, "0")}` : `${nation.dial}${String(between(0, 99999)).padStart(5, "0")}`;

export function makePerson(refDate: Date, opt: { age?: [number, number]; sex?: "male" | "female" } = {}): Person {
  const nation = weighted(N, (n) => n.w);
  const gender = opt.sex ?? (rand() < 0.51 ? "female" : "male");
  const range: [number, number] = opt.age ?? weighted([[2, 12], [13, 19], [20, 34], [35, 49], [50, 64], [65, 82]] as [number, number][], (_, i) => [9, 6, 29, 29, 18, 9][i]!);
  const age = between(range[0], range[1]);
  const firsts = list(gender === "male" ? nation.m : nation.f);
  const males = list(nation.s), females = nation.fs ? list(nation.fs) : males;
  let first = "", idx = 0, name = "";
  for (let i = 0; i < 400; i += 1) {
    first = pick(firsts); idx = between(0, males.length - 1);
    name = `${first} ${(gender === "male" ? males : females)[idx]}`;
    if (i > 200) name = `${first} ${pick(firsts)} ${(gender === "male" ? males : females)[idx]}`;
    if (!used.has(name)) break;
  }
  used.add(name);
  const birth = new Date(Date.UTC(refDate.getUTCFullYear() - age, refDate.getUTCMonth(), refDate.getUTCDate()) - between(1, 360) * 86_400_000);
  let passport = "";
  do { passport = [...nation.pass].map((c) => c === "L" ? pick([..."CFGHJKLMNPRTVWXYZ"]) : String(between(0, 9))).join(""); } while (usedPass.has(passport));
  usedPass.add(passport);
  const other = gender === "male" ? "female" : "male";
  const otherName = (sex: "male" | "female", same: boolean) => `${pick(list(sex === "male" ? nation.m : nation.f))} ${(sex === "male" ? males : females)[same ? idx : between(0, males.length - 1)]}`;
  let companion: Person["companion"] = null;
  if (age < 18) { const sex = rand() < 0.6 ? "female" : "male"; companion = { name: otherName(sex, true), phone: phone(nation), rel: sex === "female" ? "mother" : "father" }; }
  else if (rand() < 0.85) {
    if (age < 28) companion = { name: otherName(other, false), phone: phone(nation), rel: other === "male" ? "boyfriend" : "girlfriend" };
    else if (age > 62 && rand() < 0.4) { const sex = rand() < 0.5 ? "male" : "female"; companion = { name: otherName(sex, true), phone: phone(nation), rel: sex === "male" ? "son" : "daughter" }; }
    else companion = { name: otherName(other, true), phone: phone(nation), rel: "spouse" };
  }
  const num = between(2, 148), street = pick(list(nation.streets)), city = pick(nation.home);
  const parts = name.split(" ");
  return {
    name, gender, nationality: nation.n, passport, age, birthdate: birth.toISOString().slice(0, 10), phone: phone(nation), alt: rand() < 0.25 ? phone(nation) : undefined,
    // example.com never belongs to a real person, so nothing can be sent to one by mistake.
    email: `${ascii(parts[0]!)}.${ascii(parts.slice(1).join(""))}${String(birth.getUTCFullYear()).slice(2)}@example.com`,
    address: `${nation.order ? `${num} ${street}` : `${street} ${num}`}, ${city}`, pay: nation.pay, companion,
  };
}
