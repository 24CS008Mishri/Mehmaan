export type EmergencyKind = 'electrical' | 'fire' | 'gas' | 'medical' | 'physical-danger';

const danger: Record<EmergencyKind, RegExp> = {
  gas: /\b(?:gas leak|(?:smell|odou?r) (?:of )?(?:natural |cooking )?gas|(?:gas|propane) (?:is )?leaking|smells? (?:like|of) (?:gas|rotten eggs)|(?:lpg|gas) cylinder (?:is )?hissing)\b|गैस (?:की गंध|लीक)|ગેસ(?:ની ગંધ| લીક)/iu,
  electrical: /(?:\b(?:sparks?|sparking|burn\w*|smok\w*|sizzl\w*|electric shock|hot to the touch)\b.{0,65}\b(?:socket|outlet|wires?|plug|switch|charger|electrical panel)\b|\b(?:socket|outlet|wires?|plug|switch|charger|electrical panel)\b.{0,65}\b(?:sparks?|sparking|burn\w*|smok\w*|sizzl\w*|hot to the touch)\b|\b(?:electric(?:al)? shock|electrocut\w*)\b|(?:सॉकेट|प्लग).{0,45}(?:जल|चिंगारी)|(?:સોકેટ|પ્લગ).{0,45}(?:બળ|તણખા))/iu,
  fire: /\b(?:on fire|there(?:'s| is) (?:a )?(?:fire|smoke)(?!\s+(?:exit|drill|extinguisher|door|safety|blanket|station|pit|detector|alarm))|(?:room|hall(?:way)?|corridor|building) (?:is )?fill(?:ing|ed) with smoke|(?:smell|see) (?:of |some )?(?:smoke|flames|something burning)|smoke (?:is )?(?:from|coming|pouring|in|everywhere|filling)|(?:smoke|fire) alarm (?:is )?(?:going off|sounding)|burning (?:smell|odou?r))\b|आग लग|धुआँ|ધુમાડો|આગ લાગી/iu,
  medical: /\b(?:can(?:'t|not) breathe|not breathing|struggling to breathe|shortness of breath|chest pain|unconscious|won't wake up|won’t wake up|passed out|collapsed|seizure|choking|bleeding heavily|heavy bleeding|heart attack|medical emergency)\b|सांस नहीं|साँस नहीं|बेहोश|શ્વાસ નથી|બેભાન/iu,
  'physical-danger': /\b(?:immediate danger|someone (?:is )?(?:attacking|threatening|following|trying to hurt|trying to break in)|(?:being|been) (?:attacked|assaulted)|(?:trying|attempting) to (?:break|force their way) (?:in|into)|(?:won't|won’t|will not) let (?:me|us) leave|threatened (?:me|us)|has a (?:gun|knife))\b|जान को खतरा|જીવને જોખમ/iu,
};

export function guestEmergency(text: string): EmergencyKind | undefined {
  for (const raw of text.split(/[.!?;]+|\bbut\b/iu)) {
    const clause = raw.replace(/\b(?:no|not|never|isn['’]t|aren['’]t)\s+(?:any\s+)?(?:smoke|smoking|fire|sparks?|sparking|burning|gas leak|on fire)\b/giu, '');
    if (/^\s*(?:what (?:should|do) (?:i|we) do if|what if|in case of|where (?:is|are) (?:the )?|is there (?:a |an )?(?:smoke alarm|fire exit)|(?:there (?:is|are) |i (?:see|smell) )?no (?:smoke|fire|sparks?|gas leak)|(?:i|we) (?:do not|don['’]t) (?:see|smell) (?:any )?(?:smoke|fire|gas))/iu.test(clause)) continue;
    for (const kind of Object.keys(danger) as EmergencyKind[]) {
      if (danger[kind].test(clause)) return kind;
    }
  }
}

export const emergencyGuidance: Record<EmergencyKind, string> = {
  electrical: 'Move away from the socket or electrical equipment and avoid touching it. If you notice smoke, fire, or immediate danger, leave if you can do so safely and call emergency services from a safe place. Contact reception immediately.',
  fire: 'Leave by a safe exit if you can. Call emergency services immediately from a safe place and contact reception when safe.',
  gas: 'Leave the area immediately. Avoid electrical switches, flames, and using your phone near the smell. From a safe place, call emergency services and then contact reception.',
  medical: 'Call emergency services immediately and follow their instructions. Ask someone nearby to contact reception and direct responders to you.',
  'physical-danger': 'Move to a safe place if you can. Call emergency services immediately and contact reception when safe.',
};
